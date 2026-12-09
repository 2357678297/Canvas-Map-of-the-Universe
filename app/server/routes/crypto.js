import { Router } from "express";
import { encrypt, decrypt, sign, verify, generateSecret, generateApiKey } from "../crypto/index.js";
import { requireAuth } from "../middleware/auth.js";
import { env } from "../config/env.js";
const router = Router();
router.post("/encrypt", requireAuth, (req, res) => {
  const { plaintext } = req.body;
  if (!plaintext) return res.status(400).json({ error: "Missing plaintext" });
  const ciphertext = encrypt(plaintext, env.MASTER_ENCRYPTION_KEY);
  const decrypted = decrypt(ciphertext, env.MASTER_ENCRYPTION_KEY);
  res.json({ original: plaintext, ciphertext, decrypted, verified: plaintext === decrypted });
});
router.post("/encrypt-json", requireAuth, (req, res) => {
  const { data } = req.body;
  if (!data) return res.status(400).json({ error: "Missing data" });
  const plaintext = JSON.stringify(data);
  const ciphertext = encrypt(plaintext, env.MASTER_ENCRYPTION_KEY);
  res.json({ ciphertext });
});

router.post("/sign", requireAuth, (req, res) => {
  const { data } = req.body;
  if (!data) return res.status(400).json({ error: "Missing data" });
  const signature = sign(data, env.HMAC_SECRET);
  const valid = verify(data, signature, env.HMAC_SECRET);
  res.json({ data, signature, verified: valid });
});
router.get("/generate", requireAuth, (req, res) => {
  res.json({ secret48: generateSecret(48), secret32: generateSecret(32), apiKey: generateApiKey() });
});
export default router;
