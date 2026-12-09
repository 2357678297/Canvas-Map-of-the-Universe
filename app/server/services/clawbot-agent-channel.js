import crypto from "crypto";
import fs from "fs";
import { dirname, join } from "path";
import { spawn } from "child_process";

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const CONFIRMATION_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJSON(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

function digest(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function confirmationCode() {
  const bytes = crypto.randomBytes(8);
  let code = "";
  for (const byte of bytes) code += CONFIRMATION_ALPHABET[byte & 31];
  return code;
}

function splitText(text, maxLength = 1600) {
  const source = String(text || "").trim();
  if (!source) return [];
  const chunks = [];
  let rest = source;
  while (rest.length > maxLength) {
    let end = rest.lastIndexOf("\n", maxLength);
    if (end < Math.floor(maxLength * 0.5)) end = maxLength;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function parseClawBotLogLine(line = "") {
  const match = String(line).match(/\[Bot:\s*([^|\]]+)\s*\|\s*Message from\s+([^\]]+)\]:\s*(.*)$/);
  if (!match) return null;
  return { botId: match[1].trim(), senderId: match[2].trim(), text: match[3].trim() };
}

/** True when a docker log line looks like terminal QR block art. */
export function isClawBotQrArtLine(line = "") {
  const sample = String(line || "").replace(/\r/g, "").trimEnd();
  if (sample.length < 16) return false;
  let hits = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0);
    if (ch === " " || (code >= 0x2580 && code <= 0x259F)) hits += 1;
  }
  return hits / sample.length >= 0.8;
}

/**
 * Convert half-block terminal QR art into a boolean matrix (true = black).
 * Each char is 1 module wide and 2 modules tall.
 */
export function parseClawBotQrArtLines(lines = []) {
  const rows = (Array.isArray(lines) ? lines : String(lines).split(/\r?\n/))
    .map(line => String(line || "").replace(/\r/g, "").trimEnd())
    .filter(line => isClawBotQrArtLine(line));
  if (rows.length < 8) return null;

  const width = Math.max(...rows.map(r => r.length));
  const matrix = [];
  for (const row of rows) {
    const upper = [];
    const lower = [];
    for (let i = 0; i < width; i += 1) {
      const ch = row[i] || " ";
      let top = false;
      let bottom = false;
      if (ch === "█" || ch === "\u2588") { top = true; bottom = true; }
      else if (ch === "▀" || ch === "\u2580") { top = true; bottom = false; }
      else if (ch === "▄" || ch === "\u2584") { top = false; bottom = true; }
      else if (ch === "▌" || ch === "\u258C") { top = true; bottom = true; }
      else if (ch === "▐" || ch === "\u2590") { top = true; bottom = true; }
      else { top = false; bottom = false; }
      upper.push(top);
      lower.push(bottom);
    }
    matrix.push(upper, lower);
  }
  return matrix;
}

export function qrMatrixToSvgDataUrl(matrix, scale = 6) {
  if (!matrix?.length || !matrix[0]?.length) return "";
  const h = matrix.length;
  const w = matrix[0].length;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w * scale} ${h * scale}" shape-rendering="crispEdges">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
  ];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (matrix[y][x]) {
        parts.push(`<rect x="${x * scale}" y="${y * scale}" width="${scale}" height="${scale}" fill="#000000"/>`);
      }
    }
  }
  parts.push("</svg>");
  return `data:image/svg+xml;base64,${Buffer.from(parts.join(""), "utf8").toString("base64")}`;
}

export function extractLatestClawBotQr(logText = "") {
  const lines = String(logText || "").split(/\r?\n/);
  let current = [];
  let latest = null;
  const flush = () => {
    if (current.length >= 8) latest = current.slice();
    current = [];
  };
  for (const line of lines) {
    if (isClawBotQrArtLine(line)) current.push(line.replace(/\r/g, "").trimEnd());
    else flush();
  }
  flush();
  if (!latest) return null;
  const matrix = parseClawBotQrArtLines(latest);
  if (!matrix) return null;
  return {
    ascii: latest.join("\n"),
    matrix,
    imageDataUrl: qrMatrixToSvgDataUrl(matrix, 6),
  };
}

const OFFLINE_HINT = "ClawBot 已掉线，需要重新登录";
const SEND_NOT_FOUND_HINT = "ClawBot 可收消息但回发失败（Bot not found），已尝试自愈";
const CONTEXT_EXPIRED_HINT = "ClawBot 会话上下文已失效，请先向机器人发送任意消息后重试";
const SELF_HEAL_COOLDOWN_MS = 10 * 60 * 1000;
const SELF_HEAL_WAIT_MS = 3500;
const SEND_PROBE_COOLDOWN_MS = 60 * 1000;

/** Detect login/session health from ClawBot docker log lines. */
export function parseClawBotHealthLine(line = "") {
  const text = String(line || "");
  if (!text.trim()) return null;
  if (
    /No login bots found/i.test(text)
    || /Starting QR Code login/i.test(text)
    || /QR code expired/i.test(text)
    || /QR Code expired/i.test(text)
    || /refreshing\.{0,3}\s*QR/i.test(text)
  ) {
    return { alive: false, reason: "login_required", message: OFFLINE_HINT };
  }
  if (/logged in successfully/i.test(text) || /Bot logged in/i.test(text) || /login success/i.test(text)) {
    return { alive: true, reason: "login_success", message: "" };
  }
  return null;
}

export function isClawBotContextExpiredResponse(statusCode, body = {}) {
  const message = [body?.error, body?.message, body?.msg]
    .filter(Boolean)
    .map(value => String(value))
    .join(" ");
  return Number(statusCode) >= 400 && /prepare failed|context not ready/i.test(message);
}

function contextExpiredError() {
  const error = new Error(CONTEXT_EXPIRED_HINT);
  error.code = "CLAWBOT_CONTEXT_EXPIRED";
  return error;
}

export function createClawBotAgentChannel({
  dataDir,
  adminAgentService,
  authFile = process.env.CLAWBOT_AUTH_FILE || "/opt/weclawbot-api/config/auth.json",
  baseUrl = process.env.CLAWBOT_BASE_URL || "http://127.0.0.1:26322",
  containerName = process.env.CLAWBOT_CONTAINER || "weclawbot-api",
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  restartContainerImpl = null,
  selfHealWaitMs = SELF_HEAL_WAIT_MS,
  now = () => Date.now(),
  logger = console,
} = {}) {
  const confirmationFile = join(dataDir, "agent", "clawbot-confirmations.json");
  let watcher = null;
  let restartTimer = null;
  let stopped = true;
  const lineBuffers = { stdout: "", stderr: "" };
  let messageQueue = Promise.resolve();
  let lastIncomingAt = null;
  let lastSentAt = null;
  let lastError = "";
  let incomingCount = 0;
  let blockedCount = 0;
  /** null = unknown until first health signal; true/false after evidence */
  let sessionAlive = null;
  let sessionReason = "";
  let sessionMessage = "";
  let lastSessionSignalAt = null;
  let latestQr = null;
  let latestQrAt = null;
  let latestQrExpired = false;
  let qrCollect = [];
  const recentMessages = new Map();
  /** null unknown | true ok | false cannot send */
  let sendReady = null;
  let sendState = "unknown";
  let lastSendError = "";
  let lastSelfHealAt = 0;
  let selfHealCount = 0;
  let lastProbeAt = 0;
  let healing = false;

  function credentials() {
    const config = readJSON(authFile, {});
    const entries = Object.entries(config.bots || {});
    if (!entries.length) return null;
    const [key, bot] = entries.find(([, item]) => (
      item?.bot_id && item?.api_token && item?.ilink_user_id && item?.context_token
    )) || entries[0];
    return {
      botId: String(bot.bot_id || key || ""),
      apiToken: String(bot.api_token || ""),
      ownerId: String(bot.ilink_user_id || ""),
      contextReady: Boolean(bot.context_token),
    };
  }

  function markSession(alive, reason = "", message = "") {
    sessionAlive = Boolean(alive);
    sessionReason = String(reason || "");
    sessionMessage = sessionAlive ? "" : String(message || OFFLINE_HINT);
    lastSessionSignalAt = new Date(now()).toISOString();
  }

  function markSend(ready, state = "", error = "") {
    sendReady = ready == null ? null : Boolean(ready);
    sendState = String(state || (sendReady === true ? "ok" : sendReady === false ? "error" : "unknown"));
    lastSendError = sendReady === false ? String(error || "").slice(0, 300) : "";
    if (sendReady === false && lastSendError) {
      lastError = lastSendError;
    } else if (sendReady === true && (lastError === SEND_NOT_FOUND_HINT || String(lastError).startsWith("ClawBot send failed") || String(lastError).includes("Bot not found"))) {
      lastError = "";
    }
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function observeHealthLine(line) {
    const health = parseClawBotHealthLine(line);
    if (!health) return false;
    markSession(health.alive, health.reason, health.message);
    if (!health.alive) {
      lastError = health.message || OFFLINE_HINT;
    } else if (lastError === OFFLINE_HINT || lastError === "login_required") {
      lastError = "";
    }
    return true;
  }

  function commitQrCollect() {
    if (qrCollect.length < 8) {
      qrCollect = [];
      return false;
    }
    const ascii = qrCollect.join("\n");
    const matrix = parseClawBotQrArtLines(qrCollect);
    qrCollect = [];
    if (!matrix) return false;
    latestQr = {
      ascii,
      imageDataUrl: qrMatrixToSvgDataUrl(matrix, 6),
      rows: matrix.length,
      cols: matrix[0].length,
    };
    latestQrAt = new Date(now()).toISOString();
    latestQrExpired = false;
    return true;
  }

  function observeQrLine(line) {
    const text = String(line || "").replace(/\r/g, "");
    if (isClawBotQrArtLine(text)) {
      qrCollect.push(text.trimEnd());
      if (qrCollect.length > 80) qrCollect = qrCollect.slice(-80);
      return true;
    }
    if (qrCollect.length) commitQrCollect();
    if (/QR code expired/i.test(text)) {
      latestQrExpired = true;
    }
    if (/logged in successfully/i.test(text) || /Bot logged in/i.test(text) || /login success/i.test(text)) {
      latestQr = null;
      latestQrExpired = false;
      latestQrAt = new Date(now()).toISOString();
    }
    return false;
  }

  async function refreshLoginQrFromLogs({ tail = 160 } = {}) {
    const lines = await new Promise((resolve) => {
      try {
        const child = spawnImpl("docker", ["logs", "--tail", String(Math.max(40, Math.min(400, Number(tail) || 160))), containerName], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        let out = "";
        let err = "";
        child.stdout?.on("data", chunk => { out += String(chunk || ""); });
        child.stderr?.on("data", chunk => { err += String(chunk || ""); });
        child.on("error", () => resolve(""));
        child.on("close", () => resolve(out || err || ""));
        setTimeout(() => {
          try { if (!child.killed) child.kill(); } catch {}
          resolve(out || err || "");
        }, 4000).unref?.();
      } catch {
        resolve("");
      }
    });
    const found = extractLatestClawBotQr(lines);
    if (found) {
      latestQr = {
        ascii: found.ascii,
        imageDataUrl: found.imageDataUrl,
        rows: found.matrix.length,
        cols: found.matrix[0].length,
      };
      latestQrAt = new Date(now()).toISOString();
      const artLines = found.ascii.split("\n");
      const artEndMarker = artLines[artLines.length - 1] || "";
      const artEnd = lines.lastIndexOf(artEndMarker);
      latestQrExpired = artEnd >= 0
        ? lines.slice(artEnd + artEndMarker.length).some((chunk) => /QR code expired/i.test(chunk))
        : /QR code expired/i.test(lines);
      markSession(false, "login_required", OFFLINE_HINT);
      return getLoginQr();
    }
    if (/No login bots found|Starting QR Code login|QR code expired/i.test(lines)) {
      markSession(false, "login_required", OFFLINE_HINT);
    }
    return getLoginQr();
  }

  function getLoginQr() {
    return {
      available: Boolean(latestQr?.imageDataUrl || latestQr?.ascii),
      expired: Boolean(latestQrExpired),
      updatedAt: latestQrAt,
      imageDataUrl: latestQr?.imageDataUrl || "",
      ascii: latestQr?.ascii || "",
      message: !latestQr
        ? "暂无可用二维码，请点击刷新或确认 ClawBot 容器正在等待扫码"
        : latestQrExpired
          ? "二维码可能已过期，请点击刷新获取最新码"
          : "请使用绑定微信扫码登录",
    };
  }

  function status() {
    const auth = credentials();
    const primaryMessage = sessionAlive === false
      ? (sessionMessage || OFFLINE_HINT)
      : (sendReady === false ? (lastSendError || SEND_NOT_FOUND_HINT) : "");
    return {
      configured: Boolean(auth),
      apiReady: Boolean(auth?.botId && auth?.apiToken),
      contextReady: Boolean(auth?.contextReady),
      authorizedSenderBound: Boolean(auth?.ownerId),
      // Credentials alone are not proof of live WeChat session.
      sessionAlive,
      sessionState: sessionAlive === false ? "offline" : sessionAlive === true ? "online" : "unknown",
      sessionReason,
      sessionMessage: sessionAlive === false ? (sessionMessage || OFFLINE_HINT) : "",
      lastSessionSignalAt,
      hasLoginQr: Boolean(latestQr?.imageDataUrl || latestQr?.ascii),
      loginQrUpdatedAt: latestQrAt,
      loginQrExpired: Boolean(latestQrExpired),
      listening: Boolean(watcher && !watcher.killed && !stopped),
      incomingCount,
      blockedCount,
      lastIncomingAt,
      lastSentAt,
      hasError: Boolean(lastError) || sessionAlive === false || sendReady === false,
      sendReady,
      sendState,
      lastSendError: lastSendError || "",
      sendMessage: sendReady === false ? (lastSendError || SEND_NOT_FOUND_HINT) : "",
      selfHealCount,
      lastSelfHealAt: lastSelfHealAt ? new Date(lastSelfHealAt).toISOString() : null,
      primaryMessage,
    };
  }

  function isBotNotFound(statusCode, body = {}) {
    const code = Number(body?.code || statusCode || 0);
    const msg = String(body?.message || body?.error || body?.msg || "");
    return Number(statusCode) === 404 || code === 404 || /bot not found/i.test(msg);
  }

  async function postMessage(auth, text) {
    const response = await fetchImpl(`${String(baseUrl).replace(/\/+$/, "")}/bots/${encodeURIComponent(auth.botId)}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${auth.apiToken}`,
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => ({}));
    return { response, body };
  }

  async function restartClawBotContainer() {
    if (typeof restartContainerImpl === "function") {
      await restartContainerImpl(containerName);
      return true;
    }
    await new Promise((resolve, reject) => {
      try {
        const child = spawnImpl("docker", ["restart", containerName], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        let err = "";
        child.stderr?.on("data", chunk => { err += String(chunk || ""); });
        child.on("error", reject);
        child.on("close", (code) => {
          if (Number(code) === 0) resolve(true);
          else reject(new Error(`docker restart failed (${code})${err ? `: ${err.slice(0, 120)}` : ""}`));
        });
        setTimeout(() => {
          try { if (!child.killed) child.kill(); } catch {}
          reject(new Error("docker restart timed out"));
        }, 30_000).unref?.();
      } catch (error) {
        reject(error);
      }
    });
    return true;
  }

  async function selfHealBotMap({ reason = "bot_not_found" } = {}) {
    if (healing) return { healed: false, reason: "busy" };
    const elapsed = now() - Number(lastSelfHealAt || 0);
    if (lastSelfHealAt && elapsed < SELF_HEAL_COOLDOWN_MS) {
      return { healed: false, reason: "cooldown", remainingMs: SELF_HEAL_COOLDOWN_MS - elapsed };
    }
    healing = true;
    lastSelfHealAt = now();
    selfHealCount += 1;
    logger.warn?.("[CLAWBOT/AGENT]", `self-heal start (${reason}) #${selfHealCount}`);
    try {
      await restartClawBotContainer();
      // Force docker logs --follow to reattach after container lifecycle.
      if (watcher && !watcher.killed) {
        try { watcher.kill(); } catch {}
      }
      await sleep(selfHealWaitMs);
      return { healed: true, reason };
    } catch (error) {
      const msg = String(error?.message || "self_heal_failed").slice(0, 200);
      logger.error?.("[CLAWBOT/AGENT]", `self-heal failed: ${msg}`);
      return { healed: false, reason: "restart_failed", error: msg };
    } finally {
      healing = false;
    }
  }

  async function sendOne(text) {
    const auth0 = credentials();
    if (!auth0?.botId || !auth0.apiToken) throw new Error("ClawBot is not logged in");
    if (!auth0.contextReady) throw new Error("ClawBot message context is not ready");

    const attempt = async () => {
      const auth = credentials();
      if (!auth?.botId || !auth.apiToken) throw new Error("ClawBot is not logged in");
      if (!auth.contextReady) throw new Error("ClawBot message context is not ready");
      return postMessage(auth, text);
    };

    try {
      let { response, body } = await attempt();
      if (!response.ok || Number(body?.code || response.status) >= 400) {
        if (isClawBotContextExpiredResponse(response.status, body)) {
          markSend(false, "context_expired", CONTEXT_EXPIRED_HINT);
          throw contextExpiredError();
        }
        if (response.status === 401 || response.status === 403) {
          markSession(false, "send_unauthorized", OFFLINE_HINT);
          markSend(false, "unauthorized", OFFLINE_HINT);
          throw new Error(`ClawBot send failed (${response.status})`);
        }

        if (isBotNotFound(response.status, body)) {
          markSend(false, "bot_not_found", SEND_NOT_FOUND_HINT);
          // Soft retry: re-read auth map only.
          ({ response, body } = await attempt());
          if (response.ok && Number(body?.code || response.status) < 400) {
            lastSentAt = new Date(now()).toISOString();
            lastError = "";
            markSession(true, "send_ok", "");
            markSend(true, "ok", "");
            return true;
          }
          if (!isBotNotFound(response.status, body)) {
            markSend(false, "error", `ClawBot send failed (${response.status})`);
            throw new Error(`ClawBot send failed (${response.status})`);
          }

          const heal = await selfHealBotMap({ reason: "bot_not_found" });
          if (heal.healed) {
            ({ response, body } = await attempt());
            if (response.ok && Number(body?.code || response.status) < 400) {
              lastSentAt = new Date(now()).toISOString();
              lastError = "";
              markSession(true, "send_ok_after_heal", "");
              markSend(true, "ok", "");
              logger.warn?.("[CLAWBOT/AGENT]", "self-heal recovered send path");
              return true;
            }
          }

          const detail = heal.healed ? "after_restart" : (heal.reason || "heal_skipped");
          markSend(false, "bot_not_found", `${SEND_NOT_FOUND_HINT}（${detail}）`);
          throw new Error(`ClawBot send failed (404 bot_not_found ${detail})`);
        }

        markSend(false, "error", `ClawBot send failed (${response.status})`);
        throw new Error(`ClawBot send failed (${response.status})`);
      }

      lastSentAt = new Date(now()).toISOString();
      lastError = "";
      markSession(true, "send_ok", "");
      markSend(true, "ok", "");
      return true;
    } catch (error) {
      const msg = String(error?.message || "");
      if (/not logged in|unauthorized|401|403/i.test(msg)) {
        markSession(false, "send_failed", OFFLINE_HINT);
        markSend(false, "unauthorized", OFFLINE_HINT);
      } else if (/404|bot_not_found/i.test(msg)) {
        markSend(false, "bot_not_found", lastSendError || SEND_NOT_FOUND_HINT);
      } else if (sendReady !== false) {
        markSend(false, "error", msg.slice(0, 300));
      }
      throw error;
    }
  }

  async function sendText(text) {
    const chunks = splitText(text);
    if (!chunks.length) return { sent: false, chunks: 0 };
    for (const chunk of chunks) await sendOne(chunk);
    return { sent: true, chunks: chunks.length };
  }

  function loadConfirmations() {
    const time = now();
    const rows = readJSON(confirmationFile, []);
    const active = rows.filter(row => !row.usedAt && Number(row.expiresAt || 0) > time).slice(0, 100);
    if (active.length !== rows.length) writeJSON(confirmationFile, active);
    return active;
  }

  function createConfirmation(action, senderId) {
    const code = confirmationCode();
    const rows = loadConfirmations();
    rows.unshift({
      id: `claw_confirm_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      actionId: action.id,
      senderHash: digest(senderId),
      codeHash: digest(`${senderId}\0${code}`),
      createdAt: now(),
      expiresAt: now() + CONFIRMATION_TTL_MS,
      usedAt: null,
    });
    writeJSON(confirmationFile, rows.slice(0, 100));
    return code;
  }

  function claimConfirmation(senderId, code) {
    const rows = loadConfirmations();
    const senderHash = digest(senderId);
    const codeHash = digest(`${senderId}\0${String(code || "").toUpperCase()}`);
    const index = rows.findIndex(row => row.senderHash === senderHash && row.codeHash === codeHash);
    if (index < 0) return null;
    const claimed = rows[index];
    rows[index] = { ...claimed, usedAt: now() };
    writeJSON(confirmationFile, rows);
    return claimed;
  }

  async function handleAuthorizedMessage(senderId, text) {
    const cleanText = String(text || "").trim().slice(0, 1000);
    if (!cleanText) return;
    if (/^(帮助|菜单|\/help)$/i.test(cleanText)) {
      await sendText([
        "浪浪后台 Agent",
        "可发送：查看模型状态、检查图片路由、查看最近失败任务、生成巡检摘要。",
        "模型启停、显隐和维护模式会返回一次性确认码；部署、PM2、删除和密钥修改不开放微信执行。",
      ].join("\n"));
      return;
    }

    const decision = cleanText.match(/^(确认|取消)\s+([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8})$/i);
    if (decision) {
      const claimed = claimConfirmation(senderId, decision[2]);
      if (!claimed) {
        await sendText("确认码无效、已使用或已过期，请重新发送原任务。");
        return;
      }
      const action = adminAgentService.listActions().find(item => item.id === claimed.actionId);
      if (!action || action.status !== "pending") {
        await sendText("该任务已处理或已失效，没有重复执行。");
        return;
      }
      const result = decision[1] === "取消"
        ? adminAgentService.updateAction(action.id, "rejected", "clawbot-admin")
        : await adminAgentService.executeAction(action.id, "clawbot-admin");
      await sendText(result?.message || "任务状态已更新。");
      return;
    }

    const result = await adminAgentService.chat({ message: cleanText, userId: "clawbot-admin" });
    let reply = String(result.reply || "已收到，暂无可读结果。").trim();
    if (result.action?.executable && result.action.status === "pending") {
      const code = createConfirmation(result.action, senderId);
      reply += `\n\n待执行：${result.action.title}\n回复“确认 ${code}”执行，或回复“取消 ${code}”放弃。确认码 10 分钟有效。`;
    } else if (result.action) {
      reply += "\n\n该操作没有微信执行权限，未执行系统修改。";
    }
    await sendText(reply);
  }

  function handleLogLine(line) {
    const parsed = parseClawBotLogLine(line);
    if (!parsed?.text) return false;
    const auth = credentials();
    if (!auth?.ownerId || parsed.botId !== auth.botId || parsed.senderId !== auth.ownerId) {
      blockedCount += 1;
      return false;
    }
    const key = digest(`${parsed.botId}\0${parsed.senderId}\0${parsed.text}`);
    const previous = recentMessages.get(key) || 0;
    if (now() - previous < 3000) return false;
    recentMessages.set(key, now());
    for (const [item, timestamp] of recentMessages) {
      if (now() - timestamp > 60_000) recentMessages.delete(item);
    }
    incomingCount += 1;
    lastIncomingAt = new Date(now()).toISOString();
    markSession(true, "inbound_message", "");
    messageQueue = messageQueue
      .then(() => handleAuthorizedMessage(parsed.senderId, parsed.text))
      .catch(error => {
        lastError = String(error?.message || "ClawBot message failed").slice(0, 300);
        logger.error?.("[CLAWBOT/AGENT]", lastError);
      });
    return true;
  }

  function consumeOutput(chunk, stream = "stdout") {
    lineBuffers[stream] = (lineBuffers[stream] || "") + String(chunk || "");
    const lines = lineBuffers[stream].split(/\r?\n/);
    lineBuffers[stream] = lines.pop() || "";
    for (const line of lines) {
      observeHealthLine(line);
      observeQrLine(line);
      handleLogLine(line);
    }
  }

  function scheduleRestart() {
    if (stopped || restartTimer) return;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      startWatcher();
    }, 3000);
    restartTimer.unref?.();
  }

  function startWatcher() {
    if (stopped || watcher) return;
    try {
      watcher = spawnImpl("docker", ["logs", "--follow", "--since", "0s", containerName], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      watcher.stdout?.on("data", chunk => consumeOutput(chunk, "stdout"));
      watcher.stderr?.on("data", chunk => consumeOutput(chunk, "stderr"));
      watcher.on("error", error => {
        lastError = String(error?.message || "ClawBot watcher failed").slice(0, 300);
      });
      watcher.on("close", () => {
        watcher = null;
        scheduleRestart();
      });
    } catch (error) {
      watcher = null;
      lastError = String(error?.message || "ClawBot watcher failed").slice(0, 300);
      scheduleRestart();
    }
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    startWatcher();
  }

  function stop() {
    stopped = true;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (watcher && !watcher.killed) watcher.kill();
    watcher = null;
  }

  /**
   * Lightweight readiness probe. Does not self-heal by itself.
   * Avoid calling from hot status paths without force=false cooldown.
   */
  async function probeSendReady({ force = false } = {}) {
    const auth = credentials();
    if (!auth?.botId || !auth.apiToken || !auth.contextReady) {
      markSend(false, "not_ready", "ClawBot 凭证或上下文未就绪");
      return { ok: false, reason: "not_ready" };
    }
    if (!force && lastProbeAt && (now() - lastProbeAt) < SEND_PROBE_COOLDOWN_MS) {
      return {
        ok: sendReady !== false,
        reason: "cooldown",
        sendReady,
        sendState,
      };
    }
    lastProbeAt = now();
    try {
      const { response, body } = await postMessage(auth, ".");
      if (response.ok && Number(body?.code || response.status) < 400) {
        markSend(true, "ok", "");
        markSession(true, "probe_ok", "");
        return { ok: true, reason: "ok" };
      }
      if (isBotNotFound(response.status, body)) {
        markSend(false, "bot_not_found", SEND_NOT_FOUND_HINT);
        return { ok: false, reason: "bot_not_found", status: response.status };
      }
      if (isClawBotContextExpiredResponse(response.status, body)) {
        markSend(false, "context_expired", CONTEXT_EXPIRED_HINT);
        return { ok: false, reason: "context_expired", status: response.status };
      }
      markSend(false, "error", `ClawBot probe failed (${response.status})`);
      return { ok: false, reason: "error", status: response.status };
    } catch (error) {
      const msg = String(error?.message || "probe_failed").slice(0, 200);
      markSend(false, "error", msg);
      return { ok: false, reason: "error", error: msg };
    }
  }

  return {
    start,
    stop,
    status,
    sendText,
    handleLogLine,
    observeHealthLine,
    observeQrLine,
    getLoginQr,
    refreshLoginQrFromLogs,
    probeSendReady,
    selfHealBotMap,
    waitForIdle: () => messageQueue,
  };
}
