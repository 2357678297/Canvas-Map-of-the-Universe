// 浪浪实例构建路由
//
// 挂载：server.js 中 app.use("/api/lalang", createLalangInstanceRoutes({...}))
// 与 input-presets 路由共用 /api/lalang 前缀，子路径不冲突。
//
// 权限：普通登录用户只能读当前生效实例；管理端 CRUD/切换/调试全部 requireRole("admin")。
// 调试模式：默认关闭；开启后 draft 实例可见、模拟运行可用、聊天 SSE 附带 _debug 元信息。

import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";

const MAX_SIMULATE_MESSAGES = 50;

export function createLalangInstanceRoutes({
  service,
  // 调试模拟依赖注入（chat.js 同款技能匹配管线，避免本文件直接依赖实现细节）
  resolveSkillSelection = null,
  describeModelRoute = null,
} = {}) {
  const router = Router();

  function requireDebug(req, res, next) {
    if (!service.getRuntimeState().debugMode) {
      return res.status(409).json({ error: "调试模式未开启，请先开启调试模式" });
    }
    next();
  }

  function debugPayload(extra = {}) {
    const runtime = service.getRuntimeState();
    return {
      debugMode: runtime.debugMode,
      lastSimulateAt: runtime.lastSimulateAt || "",
      ...extra,
    };
  }

  // 当前生效实例（登录用户即可读，窗口启动时拉取）
  router.get("/instance", requireAuth, (_req, res) => {
    try {
      const instance = service.resolveActive();
      res.json({ ok: true, instance, debug: debugPayload() });
    } catch (error) {
      res.status(500).json({ error: error.message || "浪浪实例读取失败" });
    }
  });

  // ── 管理端：实例 CRUD ────────────────────────────────────
  router.get("/instances", requireAuth, requireRole("admin"), (_req, res) => {
    try {
      res.json({ ok: true, instances: service.listAdmin(), debug: debugPayload({ activeId: service.resolveActive()?.id || "" }) });
    } catch (error) {
      res.status(500).json({ error: error.message || "实例列表读取失败" });
    }
  });

  router.post("/instances", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.status(201).json({ ok: true, instance: service.create(req.body || {}) });
    } catch (error) {
      res.status(error.message?.includes("已存在") ? 409 : 400).json({ error: error.message || "实例创建失败" });
    }
  });

  router.put("/instances/:id", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.json({ ok: true, instance: service.update(req.params.id, req.body || {}) });
    } catch (error) {
      res.status(error.message === "实例不存在" ? 404 : error.message?.includes("至少保留") ? 409 : 400).json({ error: error.message || "实例更新失败" });
    }
  });

  router.delete("/instances/:id", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.json({ ok: true, ...service.remove(req.params.id) });
    } catch (error) {
      res.status(error.message === "实例不存在" ? 404 : 400).json({ error: error.message || "实例删除失败" });
    }
  });

  router.post("/instances/:id/activate", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.json({ ok: true, instance: service.activate(req.params.id) });
    } catch (error) {
      res.status(error.message === "实例不存在" ? 404 : 400).json({ error: error.message || "实例切换失败" });
    }
  });

  router.post("/instances/:id/duplicate", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.status(201).json({ ok: true, instance: service.duplicate(req.params.id, req.body || {}) });
    } catch (error) {
      res.status(error.message === "实例不存在" ? 404 : 400).json({ error: error.message || "实例复制失败" });
    }
  });

  // ── 调试模式 ─────────────────────────────────────────────
  router.get("/debug/status", requireAuth, requireRole("admin"), (_req, res) => {
    res.json({ ok: true, debug: debugPayload({ activeId: service.resolveActive()?.id || "" }) });
  });

  router.post("/debug/toggle", requireAuth, requireRole("admin"), (req, res) => {
    try {
      const state = service.setDebugMode(req.body?.enabled === true);
      res.json({ ok: true, debug: debugPayload() });
    } catch (error) {
      res.status(400).json({ error: error.message || "调试模式切换失败" });
    }
  });

  // 模拟运行：走真实技能匹配与上下文组装顺序，但不调用上游模型、不扣费。
  router.post("/debug/simulate", requireAuth, requireRole("admin"), requireDebug, async (req, res) => {
    try {
      const messages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-MAX_SIMULATE_MESSAGES) : [];
      const latestUser = [...messages].reverse().find(m => m.role === "user");
      const text = typeof latestUser?.content === "string" ? latestUser.content.trim().slice(0, 2000) : "";
      if (!text && !(Array.isArray(latestUser?.images) && latestUser.images.length)) {
        return res.status(400).json({ error: "模拟运行至少需要一条用户消息" });
      }
      const hasImages = Array.isArray(latestUser?.images) && latestUser.images.length > 0;
      const startedAt = Date.now();
      let skill = null;
      let skillError = "";
      const steps = [];
      steps.push({ step: "messages", detail: `清洗后 ${messages.length} 条消息，最近用户消息 ${text.length} 字${hasImages ? " + 图片" : ""}` });
      if (resolveSkillSelection) {
        try {
          const selection = resolveSkillSelection({ text, hasImages, skillId: String(req.body?.skillId || "") });
          skill = selection.skill || null;
          steps.push({ step: "skill", detail: selection.via ? `命中技能 ${selection.skill?.name || "(无)"}（${selection.via}）` : "未命中任何技能" });
        } catch (error) {
          skillError = error.message || "技能匹配失败";
          steps.push({ step: "skill", detail: skillError });
        }
      } else {
        steps.push({ step: "skill", detail: "技能匹配器未注入，跳过" });
      }
      const contextOrder = ["system", "skill", "modelCatalog", "assistantContext", "summary", "rag(top3)", "webSearch(受控)", "最近消息"];
      const active = service.resolveActive();
      const result = {
        ok: true,
        simulatedAt: new Date(Date.now() - (Date.now() - startedAt)).toISOString(),
        tookMs: Date.now() - startedAt,
        instance: { id: active?.id || "", name: active?.name || "" },
        skill: skill ? { id: skill.id || skill.name || "", name: skill.name || "", label: skill.label || "" } : null,
        skillAllowedByInstance: !skill || !active?.config?.enabledSkillIds?.length
          ? true
          : active.config.enabledSkillIds.includes(String(skill.id || skill.name || "").toLowerCase()),
        contextOrder,
        wouldCallUpstream: false,
        billing: "模拟运行不预扣积分、不写台账",
        steps,
        warnings: [
          ...(skillError ? [skillError] : []),
          ...(active?.config?.enabledSkillIds?.length ? [`实例启用了技能白名单（${active.config.enabledSkillIds.length} 项），白名单外技能会被忽略`] : []),
        ],
      };
      if (describeModelRoute) {
        try { result.modelRoute = describeModelRoute(); } catch { result.modelRoute = null; }
      }
      res.json({ ok: true, simulation: result });
    } catch (error) {
      res.status(400).json({ error: error.message || "模拟运行失败" });
    }
  });

  return router;
}

export default createLalangInstanceRoutes;
