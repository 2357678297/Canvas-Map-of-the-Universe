import { Router } from "express";
import { createCollection } from "../crypto/store.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
const settingsCol = createCollection("promptcraft_settings");

/**
 * GET /api/promptcraft/settings
 * 读取当前登录用户的 PromptCraft 插件设置
 * 仅已登录 PromptCraft 的用户有数据
 */
router.get("/settings", requireAuth, (req, res) => {
  const all = settingsCol.find(() => true);
  const record = all.find((s) => s.userId === req.user.id);
  res.json({ ok: true, settings: record?.settings || {} });
});

/**
 * PUT /api/promptcraft/settings
 * 保存/更新当前登录用户的 PromptCraft 插件设置
 */
router.put("/settings", requireAuth, (req, res) => {
  const { settings } = req.body;
  if (!settings || typeof settings !== "object") {
    return res.status(400).json({ ok: false, error: "Missing settings" });
  }

  const all = settingsCol.find(() => true);
  const existing = all.find((s) => s.userId === req.user.id);

  if (existing) {
    settingsCol.update(existing.id, { settings });
  } else {
    settingsCol.insert({ userId: req.user.id, settings });
  }

  res.json({ ok: true });
});

export default router;
