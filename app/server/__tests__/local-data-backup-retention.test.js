import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalDataBackupService } from "../services/local-data-backup-service.js";

const tempDirs = new Set();

afterEach(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  tempDirs.clear();
});

describe("local data backup retention", () => {
  it("keeps every local archive instead of deleting the oldest after fourteen", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-backup-retention-"));
    tempDirs.add(dataDir);
    let day = 0;
    const service = createLocalDataBackupService({
      dataDir,
      masterKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      now: () => new Date(Date.UTC(2026, 0, 1 + day++)),
      oss: { isEnabled: () => false, config: () => ({ enabled: false }) },
    });

    for (let i = 0; i < 16; i += 1) {
      await service.createSnapshot({ reason: "retention-regression", forceArchive: true });
    }

    const status = service.status();
    const archiveFiles = fs.readdirSync(path.join(dataDir, "data-backups"))
      .filter(name => /^local_.*\.enc\.json$/.test(name));
    expect(status.snapshots).toHaveLength(16);
    expect(archiveFiles).toHaveLength(16);
    expect(status.retention.localHistory).toBe("all");
    expect(status.retention.localDailySnapshots).toBeNull();
  });
});
