/**
 * 案例管理路由（本地存储版）
 * 数据 → DATA_DIR/cases.json（与资源配置同款本地 JSON 持久化）
 * 图片 → DATA_DIR/cases-images/，经 /data/cases 静态服务
 * 完全去除 Supabase 依赖；OSS 配置就绪后仍可换用 OSS 存储。
 */
import { Router } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requireAuth } from "../middleware/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const CASES_FILE = path.join(DATA_DIR, "cases.json");
const IMAGES_DIR = path.join(DATA_DIR, "cases-images");

const router = Router();

fs.mkdirSync(IMAGES_DIR, { recursive: true });

function readCases() {
  try {
    const list = JSON.parse(fs.readFileSync(CASES_FILE, "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeCases(cases) {
  const payload = JSON.stringify(cases);
  const target = CASES_FILE;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, payload);
  fs.renameSync(temp, target);
}

// GET / — 获取案例列表
router.get("/", (req, res) => {
  const cases = readCases()
    .slice()
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  res.json({ cases });
});

// POST /upload — 上传案例图片到本地
router.post("/upload", requireAuth, (req, res) => {
  try {
    const filename = String(req.headers["x-filename"] || `case-${Date.now()}.png`);
    const base = path.basename(filename).replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]/g, "_") || "case";
    const ext = (path.extname(filename).toLowerCase().match(/\.(png|jpe?g|webp|gif)$/i) || [".png"])[0];
    const safeName = `${Date.now()}-${base}${ext}`;
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const buf = Buffer.concat(chunks);
        if (!buf.length) return res.status(400).json({ error: "图片内容为空" });
        fs.writeFileSync(path.join(IMAGES_DIR, safeName), buf);
        res.json({ url: `/data/cases/${safeName}` });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });
    req.on("error", (e) => res.status(500).json({ error: e.message }));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST / — 创建案例
router.post("/", requireAuth, (req, res) => {
  try {
    const { title, platform, category, image_url: bodyImageUrl, image_urls, description, prompt, sort_order, display_mode, jump_to, active } = req.body;
    const image_url = bodyImageUrl || image_urls;
    if (!title || !platform || !category || !image_url) {
      return res.status(400).json({ error: "标题、平台、分类、图片链接为必填" });
    }
    const cases = readCases();
    const record = {
      id: crypto.randomUUID(),
      title, platform, category,
      image_url: Array.isArray(image_url) ? image_url : String(image_url || ""),
      description: description || "",
      prompt: prompt || "",
      sort_order: sort_order || 0,
      display_mode: display_mode || "single",
      jump_to: jump_to || "studio",
      active: active !== false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    cases.push(record);
    writeCases(cases);
    res.json({ ok: true, case: record });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /:id — 更新案例
router.put("/:id", requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const { title, platform, category, image_url: bodyImageUrl, image_urls, description, prompt, sort_order, display_mode, jump_to, active } = req.body;
    const image_url = bodyImageUrl || image_urls;
    const cases = readCases();
    const index = cases.findIndex((item) => item.id === id);
    if (index < 0) return res.status(404).json({ error: "案例不存在" });
    const current = cases[index];
    const record = {
      ...current,
      id,
      title: title !== undefined ? title : current.title,
      platform: platform !== undefined ? platform : current.platform,
      category: category !== undefined ? category : current.category,
      image_url: image_url !== undefined ? (Array.isArray(image_url) ? image_url : String(image_url)) : current.image_url,
      description: description !== undefined ? description : current.description,
      prompt: prompt !== undefined ? prompt : current.prompt,
      sort_order: sort_order !== undefined ? sort_order : current.sort_order,
      display_mode: display_mode !== undefined ? display_mode : current.display_mode,
      jump_to: jump_to !== undefined ? jump_to : current.jump_to,
      active: active !== undefined ? active !== false : current.active,
      updated_at: new Date().toISOString(),
    };
    cases[index] = record;
    writeCases(cases);
    res.json({ ok: true, case: record });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /:id — 删除案例
router.delete("/:id", requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    const cases = readCases();
    const next = cases.filter((item) => item.id !== id);
    if (next.length === cases.length) return res.status(404).json({ error: "案例不存在" });
    writeCases(next);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
