/**
 * API 密钥管理路由
 */
import { Router } from "express";
import { z } from "zod";
import { createApiKey, revokeApiKey, listApiKeys } from "../auth/api-keys.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

const CreateKeySchema = z.object({
  name: z.string().min(1).max(50).default("default"),
  scopes: z.array(z.enum(["read", "write", "admin"])).default(["read"]),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

/**
 * POST /api-keys - 创建 API 密钥
 */
router.post("/", requireAuth, (req, res) => {
  try {
    const body = CreateKeySchema.parse(req.body);
    const result = createApiKey(req.user.id, body);

    res.status(201).json({
      key: result.key,
      ...result.record,
      warning: "请妥善保管此密钥，它不会再次显示!",
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "Validation failed", details: err.errors });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api-keys - 列出 API 密钥
 */
router.get("/", requireAuth, (req, res) => {
  const keys = listApiKeys(req.user.id);
  res.json({ keys });
});

/**
 * DELETE /api-keys/:id - 吊销 API 密钥
 */
router.delete("/:id", requireAuth, (req, res) => {
  const success = revokeApiKey(req.params.id, req.user.id);
  if (!success) {
    return res.status(404).json({ error: "API key not found" });
  }
  res.json({ ok: true });
});

export default router;
