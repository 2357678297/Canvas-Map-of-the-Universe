import { Router } from "express";
import { requireSoftwareKeyIdentity } from "../services/rpa-service-access.js";

const router = Router();

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.get("/", requireSoftwareKeyIdentity, (req, res) => {
  res.json(req.serviceAccess);
});

export default router;
