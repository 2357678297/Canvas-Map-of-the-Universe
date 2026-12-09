/**
 * routes/image-to-prompt.js — PromptCraft Image-to-Prompt API
 *
 * POST /api/image-to-prompt
 * Accepts images (URLs or base64) and returns a detailed text prompt
 * that describes the image for AI image generation reuse.
 *
 * Uses the same DashScope qwen-3.7-plus infrastructure as chat.js.
 */

import { Router } from "express";
import { env } from "../config/env.js";
import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createCollection } from "../crypto/store.js";
import { recordTransaction } from "../credits/transactions.js";
import { requireAuth } from "../middleware/auth.js";
import { randomUUID } from "crypto";
import { consumeFreeQuota, getQuotaSnapshot, recordLedgerOnce, releaseFreeQuota, resolveTier } from "../services/membership-service.js";
import { resolveChatPricing } from "../services/chat-pricing.js";
import { resolveModelRouteFromFiles } from "../services/model-routing-service.js";
import { readConfiguredFunctionModelId, readFunctionModelSelection } from "../services/function-route-service.js";
import { renderProtocolRequest, extractResponseContent } from "../services/protocol-template-engine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
const MODELS_FILE = join(DATA_DIR, "models.json");
const PRICING_FILE = join(DATA_DIR, "pricing.json");

// ─── Credit & tier helpers (same as chat.js) ───
function getChatConfig() {
  const models = (() => { try { return JSON.parse(readFileSync(MODELS_FILE, "utf8")); } catch { return {}; } })();
  const legacy = models._chat || {
    dailyFreeRounds: 3,
    costShort: { free: 5, silver: 4, gold: 3, diamond: 2 },
    costLong: { free: 10, silver: 8, gold: 6, diamond: 4 },
    longThreshold: 800,
  };
  const pricingStore = (() => { try { return JSON.parse(readFileSync(PRICING_FILE, "utf8")); } catch { return {}; } })();
  const shortCost = resolveChatPricing(pricingStore).tier1Cost;
  return { ...legacy, costShort: { free: shortCost, member: shortCost, silver: shortCost, gold: shortCost, diamond: shortCost } };
}

function getUserTier(user) {
  const adminUsers = createCollection("users");
  const userRecord = user?.id ? adminUsers.findById(user.id) : user;
  if (!userRecord) return "free";
  const tier = resolveTier(userRecord);
  if (tier) return tier;
  if ((user.credits || 0) > 50000) return "diamond";
  if ((user.credits || 0) > 10000) return "gold";
  if ((user.credits || 0) > 2000) return "silver";
  return "free";
}

// ─── Free-round tracking (same pattern as chat.js) ───
let _freeStore = null;
function getFreeStore() {
  if (!_freeStore) _freeStore = createCollection("image2prompt_free");
  return _freeStore;
}

function getDailyKey(userId) {
  return userId + ":" + new Date().toISOString().slice(0, 10);
}

function getFreeUsed(userId) {
  const rec = getFreeStore().findById(getDailyKey(userId));
  return rec?.count || 0;
}

function incFreeUsed(userId) {
  const key = getDailyKey(userId);
  const store = getFreeStore();
  const cur = store.findById(key);
  if (cur) {
    store.update(key, { count: (cur.count || 0) + 1 });
  } else {
    store.insert({ id: key, count: 1 });
  }
}

// ─── Cleanup old records on startup ───
setTimeout(() => {
  try {
    const store = getFreeStore();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const all = store.find(() => true);
    let deleted = 0;
    for (const rec of all) {
      const datePart = rec.id.split(":")[1];
      if (datePart && datePart < cutoffStr) {
        store.delete(rec.id);
        deleted++;
      }
    }
    if (deleted > 0) console.log(`[IMG2PROMPT/FREE] Cleaned ${deleted} expired records`);
  } catch { /* silent */ }
}, 1000);

// ─── System prompt for image-to-prompt ───
const SYSTEM_PROMPT = `You are an expert AI prompt engineer specializing in reverse-engineering images into detailed, structured prompts for AI image generation.

Your task is to analyze the provided image and generate a comprehensive text prompt that could be used to recreate a similar image using AI image generation tools (like Midjourney, DALL-E, Stable Diffusion, etc.).

Analyze the image thoroughly and include:
1. **Subject**: Main subject(s), their appearance, pose, expression, clothing, and characteristics
2. **Environment**: Background, setting, location, atmosphere
3. **Lighting**: Light source, quality (soft/hard), direction, shadows
4. **Color Palette**: Dominant colors, color harmony, saturation, tone
5. **Composition**: Framing, angle, depth of field, rule of thirds, perspective
6. **Style**: Artistic style, medium (photography, digital art, oil painting, etc.), influences
7. **Texture & Details**: Surface qualities, patterns, fine details
8. **Mood & Atmosphere**: Emotional tone, vibe, ambient qualities
9. **Technical Specs**: Aspect ratio, resolution quality, lens type (if photographic)

Format the prompt as a single coherent paragraph, rich with descriptive details. Write in English only.`;

const router = Router();

/**
 * POST /api/image-to-prompt
 * Body: { images: string[], options?: { richness?, language?, includeAspectRatio?, includeWatermark?, includeText?, includeStyle?, customInstructions? } }
 * images: array of image URLs or base64 data URIs
 * Returns: { prompt: string, cost: number, remaining: number }
 */
router.post("/", requireAuth, async (req, res) => {
  let rollbackBilling = async () => {};
  try {
    const { images, options = {} } = req.body;

    // Validate images
    if (!Array.isArray(images) || images.length === 0) {
      return res.status(400).json({ error: "At least one image is required" });
    }
    if (images.length > 5) {
      return res.status(400).json({ error: "Maximum 5 images allowed" });
    }

    // ─── Credit check ───
    const user = req.user;
    if (!user) return res.status(401).json({ error: "Please login first" });

    const adminUsers = createCollection("users");
    const cfg = getChatConfig();
    const tier = getUserTier(user);
    const quotaUser = adminUsers.findById(user.id) || user;
    const quotaBefore = getQuotaSnapshot(DATA_DIR, quotaUser, "image_to_prompt");
    const cost = cfg.costShort?.[tier] || cfg.costShort?.free || 5;

    // ─── Resolve model config ───
    const modelStore = JSON.parse(readFileSync(MODELS_FILE, "utf8"));
    // 使用的模型由后台「资源管理 · 功能路由」指定；未指定时沿用历史默认
    const selection = readFunctionModelSelection(DATA_DIR, 'image-to-prompt');
    const preferredId = readConfiguredFunctionModelId(DATA_DIR, "image-to-prompt") || "qwen-3.7-plus";
    const imageToPromptModelId = selection.restricted
      ? [preferredId, ...selection.modelIds].find(id => selection.modelIds.includes(id) && modelStore[id]?.active !== false && resolveModelRouteFromFiles(DATA_DIR, id, { operation: 'chat', referenceImageCount: images.length }, modelStore).candidates.length)
      : preferredId;
    if (!imageToPromptModelId) return res.status(503).json({ error: '已勾选的图片转提示词模型均不可用，请联系管理员配置功能路由', code: 'FUNCTION_ROUTE_UNAVAILABLE' });
    const chatModel = modelStore[imageToPromptModelId] || {};
    const chatApi = chatModel.api || {};
    const routedChat = resolveModelRouteFromFiles(DATA_DIR, imageToPromptModelId, { operation: "chat", referenceImageCount: images.length }, modelStore);
    const configuredChatCandidates = routedChat.candidates.filter(candidate => candidate.apiKey);
    const chatCandidates = configuredChatCandidates.length ? configuredChatCandidates : [{
      endpoint: chatApi.endpoint || "https://dashscope.aliyuncs.com",
      model: chatApi.model || "qwen3.7-plus",
      apiKey: chatApi.apiKey || env.DASHSCOPE_API_KEY || env.GRSAI_API_KEY || "",
      authMode: chatApi.authMode || "bearer",
      providerId: "model:" + imageToPromptModelId,
    }];
    if (!chatCandidates.some(candidate => candidate.apiKey)) return res.status(500).json({ error: "AI service not configured" });

    // ─── Build richness instruction ───
    const richnessMap = {
      simple: "Write a concise, brief prompt in 1-2 sentences capturing the essence of the image.",
      balanced: "Write a moderately detailed prompt describing the main elements of the image.",
      detailed: "Write a comprehensive prompt covering all visible aspects of the image.",
      "very-detailed": "Write an extremely detailed, exhaustive prompt. Analyze every element visible including subtle background details, textures, lighting nuances, and artistic choices.",
    };
    const richnessInstruction = richnessMap[options.richness] || richnessMap.detailed;

    // ─── Language instruction ───
    const languageInstruction = options.language === "chinese"
      ? "Write the prompt in Chinese (Simplified)."
      : "Write the prompt in English only.";

    // ─── Custom sections instruction ───
    const includeSections = [];
    if (options.includeAspectRatio !== false) includeSections.push("aspect ratio / dimensions");
    if (options.includeWatermark !== false) includeSections.push("presence of watermarks or text overlays");
    if (options.includeText !== false) includeSections.push("any text, logos, or readable content visible");
    if (options.includeStyle !== false) includeSections.push("artistic style, medium, and technique");

    const sectionsInstruction = includeSections.length > 0
      ? `Specifically include analysis of: ${includeSections.join(", ")}.`
      : "";

    // ─── Custom instructions ───
    const customInstr = options.customInstructions
      ? `Additional instructions from user: ${options.customInstructions}`
      : "";

    // ─── Build user message with images ───
    const content = [
      {
        type: "text",
        text: [
          "Generate a detailed prompt based on the provided image(s).",
          richnessInstruction,
          languageInstruction,
          sectionsInstruction,
          customInstr,
          "",
          "Output ONLY the prompt text, no additional explanation, no prefixes like 'Prompt:' or 'Here is your prompt:'.",
        ].filter(Boolean).join("\n"),
      },
      ...images.slice(0, 5).map((img) => ({
        type: "image_url",
        image_url: { url: img },
      })),
    ];

    // 原子领取免费额度；没有额度时才进入积分扣费。
    const requestKey = String(req.body?.idempotencyKey || "").trim()
      || `image_to_prompt_${user.id}_${Date.now()}_${randomUUID()}`;
    const quotaResult = consumeFreeQuota(DATA_DIR, quotaUser, "image_to_prompt", requestKey);
    if (quotaResult.reused) {
      return res.status(409).json({ error: "Duplicate request", code: "IDEMPOTENT_REQUEST_REUSED", idempotencyKey: requestKey });
    }
    const isFreeToday = quotaResult.consumed;
    const freeUsed = isFreeToday ? Math.max(0, quotaResult.used - 1) : quotaResult.used;
    let paidDebited = 0;

    if (!isFreeToday && cost > 0) {
      const userRecord = adminUsers.findById(user.id);
      const userCredits = userRecord?.credits ?? 0;
      if (userCredits < cost) {
        return res.status(402).json({ error: "Insufficient credits", needed: cost, remaining: userCredits });
      }
      const debitLedger = recordLedgerOnce(DATA_DIR, {
        userId: user.id,
        jobId: "image_to_prompt_" + requestKey,
        chargeType: "debit",
        type: "debit",
        amount: cost,
        reason: "图生提示词扣费",
        idempotencyKey: requestKey,
        meta: { workflowId: "image_to_prompt", imageCount: images.length, tier },
      });
      if (debitLedger.reused) {
        return res.status(409).json({ error: "Duplicate request", code: "IDEMPOTENT_REQUEST_REUSED", idempotencyKey: requestKey });
      }
      const newCredits = Math.max(0, userCredits - cost);
      adminUsers.update(user.id, { credits: newCredits });
      user.credits = newCredits;
      paidDebited = cost;
    }

    let billingRolledBack = false;
    rollbackBilling = async () => {
      if (billingRolledBack) return;
      billingRolledBack = true;
      if (quotaResult.consumed) {
        releaseFreeQuota(DATA_DIR, user.id, "image_to_prompt", requestKey, quotaResult.date);
      }
      if (paidDebited > 0) {
        const current = adminUsers.findById(user.id);
        const restored = (current?.credits || 0) + paidDebited;
        adminUsers.update(user.id, { credits: restored });
        user.credits = restored;
        recordLedgerOnce(DATA_DIR, {
          userId: user.id,
          jobId: "image_to_prompt_" + requestKey,
          chargeType: "failure_refund",
          type: "refund",
          amount: paidDebited,
          reason: "图生提示词失败退款",
          idempotencyKey: requestKey,
          meta: { workflowId: "image_to_prompt", tier },
        });
        recordTransaction(user.id, paidDebited, "refund", "图生提示词失败退款", { requestKey, tier });
      }
    };

    // ─── Call AI ───
    let response = null;
    for (const candidate of chatCandidates) {
      if (!candidate.apiKey) continue;
      const baseUrl = String(candidate.endpoint || "").replace(/\/+$/, "");
      // 渠道带协议模板（OpenAI Chat / Gemini generateContent / 自定义）时走协议引擎，与「测试连接」同一条链路
      if (candidate.requestTemplate) {
        try {
          const spec = renderProtocolRequest({
            preset: { requestTemplate: candidate.requestTemplate, authMode: candidate.authMode, defaultBaseUrl: baseUrl },
            endpoint: baseUrl,
            apiKey: candidate.apiKey,
            unified: { model: candidate.model, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content }], maxTokens: 4096, temperature: 0.7, stream: false },
            defaultModel: candidate.model,
          });
          const attempt = await fetch(spec.url, {
            method: spec.method || "POST",
            headers: spec.headers,
            body: typeof spec.body === "string" ? spec.body : JSON.stringify(spec.body || {}),
            signal: AbortSignal.timeout(120000),
          });
          if (attempt.ok) {
            const payload = await attempt.json();
            const text = String(extractResponseContent({ preset: { responseTemplate: candidate.responseTemplate }, payload }) || "").trim();
            if (text) { response = { json: async () => ({ choices: [{ message: { content: text } }] }) }; break; }
            console.error("[IMG2PROMPT/API]", candidate.providerId || "", "empty response");
          } else {
            console.error("[IMG2PROMPT/API]", candidate.providerId || "", attempt.status, (await attempt.text()).slice(0, 300));
          }
        } catch (error) {
          console.error("[IMG2PROMPT/API]", candidate.providerId || "", error.message || error);
        }
        continue;
      }
      const dashscopeCompatible = candidate.presetId === "dashscope-compatible" || baseUrl.toLowerCase().includes("dashscope");
      const endpoint = baseUrl.includes("/chat/completions") ? baseUrl : baseUrl + (baseUrl.includes("/compatible-mode/v1") ? "/chat/completions" : dashscopeCompatible ? "/compatible-mode/v1/chat/completions" : "/v1/chat/completions");
      const headers = { "Content-Type": "application/json" };
      if (String(candidate.authMode || "bearer").toLowerCase() === "xapikey") headers["x-api-key"] = candidate.apiKey;
      else headers.Authorization = "Bearer " + candidate.apiKey;
      try {
        const attempt = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({ model: candidate.model || "qwen3.7-plus", messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content }], max_tokens: 4096, temperature: 0.7 }),
          signal: AbortSignal.timeout(120000),
        });
        if (attempt.ok) { response = attempt; break; }
        const errText = await attempt.text();
        console.error("[IMG2PROMPT/API]", candidate.providerId || "", attempt.status, errText.slice(0, 300));
      } catch (error) {
        console.error("[IMG2PROMPT/API]", candidate.providerId || "", error.message || error);
      }
    }

    if (!response) {
      await rollbackBilling();
      return res.status(502).json({ error: "AI service temporarily unavailable" });
    }

    const data = await response.json();
    const promptText = data.choices?.[0]?.message?.content?.trim() || "";

    if (!promptText) {
      await rollbackBilling();
      return res.status(500).json({ error: "AI returned empty response" });
    }

    if (isFreeToday) {
      recordLedgerOnce(DATA_DIR, {
        userId: user.id,
        jobId: "image_to_prompt_" + requestKey,
        chargeType: "free_quota",
        type: "free",
        amount: 0,
        reason: "图生提示词免费额度",
        idempotencyKey: requestKey,
        meta: { workflowId: "image_to_prompt", period: quotaResult.period, freeRound: true, used: quotaResult.used, total: quotaResult.total },
      });
    }

    // ─── Record transaction ───
    const remaining = (adminUsers.findById(user.id))?.credits ?? 0;
    recordTransaction(
      user.id,
      isFreeToday ? 0 : -cost,
      "consume",
      `Image-to-prompt${isFreeToday ? ` (free #${freeUsed + 1})` : ""}`,
      { imageCount: images.length, richness: options.richness || "detailed" }
    );

    // ─── Response ───
    res.json({
      prompt: promptText,
      cost: isFreeToday ? 0 : cost,
      remaining,
      freeUsed: isFreeToday ? freeUsed + 1 : freeUsed,
      freeTotal: quotaBefore.total,
    });
  } catch (err) {
    await rollbackBilling();
    console.error("[IMG2PROMPT/ERR]", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message || "Internal server error" });
    }
  }
});

export default router;
