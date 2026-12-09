import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createCollection } from "../crypto/store.js";
import { getUserTransactions } from "../credits/transactions.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const PRICING_FILE = path.join(DATA_DIR, "pricing.json");

const PRICING_DEFAULTS = {
  "text-to-image": 30, "image-to-image": 50,
  "ai-edit": 80
};

const FEATURE_LABELS = {
  "text-to-image": "文生图（每张）",
  "image-to-image": "图生图（每张）",
  "ai-edit": "AI编辑图片（每次）",
};

function loadPricing() {
  try { return JSON.parse(fs.readFileSync(PRICING_FILE, "utf8")); }
  catch { return PRICING_DEFAULTS; }
}

const adminUsers = createCollection("users");
const router = Router();

router.get("/", requireAuth, (req, res) => {
  const user = adminUsers.findById(req.user.id);
  const { transactions, total } = getUserTransactions(req.user.id, { limit: 50 });
  const recentTransactions = transactions.map((transaction) => ({
    ...transaction,
    user_id: transaction.userId,
    created_at: transaction.createdAt,
  }));
  res.json({ credits: user?.credits ?? 0, recentTransactions, totalTransactions: total, source: "local" });
});

router.post("/deduct", requireAuth, (req, res) => {
  const { amount } = req.body;
  if (!amount || amount < 0) return res.status(400).json({ error: "Invalid amount" });
  const user = adminUsers.findById(req.user.id);
  res.json({ deducted: amount, remaining: (user?.credits || 0) - amount });
});

// GET /pricing — 获取各功能积分消耗定价（公开）
router.get("/pricing", (req, res) => {
  const pricing = loadPricing();
  const list = Object.entries(FEATURE_LABELS).map(([feature, label]) => ({
    feature, label, credits: pricing[feature] ?? PRICING_DEFAULTS[feature] ?? 30
  }));
  res.json({ ok: true, pricing: list });
});

export default router;
