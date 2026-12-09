import { afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-tests-"));
process.env.NODE_ENV = "test";
process.env.DATA_DIR = testDataDir;
if (!/^[0-9a-f]{64}$/i.test(process.env.MASTER_ENCRYPTION_KEY || "")) process.env.MASTER_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.HMAC_SECRET ||= "test-hmac-secret";
process.env.JWT_ACCESS_SECRET ||= "test-access-secret";
process.env.JWT_REFRESH_SECRET ||= "test-refresh-secret";
process.env.FEISHU_LOG_ENABLED = "false";

afterAll(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});
