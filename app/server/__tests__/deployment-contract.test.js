import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { sha256, parsePatch, validateManifest, renderPrecisionPatch, validateDeployment, RUNNER_SHA256 } from "../../scripts/validate-theme-deployment.mjs";
import { comparePreservation } from "../../scripts/production-preservation.mjs";

const hash = value => sha256(Buffer.from(value));

function manifestFor(target = "app.js") {
  const beforeSha256 = hash("before");
  const afterSha256 = hash("after");
  return {
    protocol: "precision-replacements-v1",
    sourceAgent: "test-agent",
    changeScope: "contract regression",
    userSummary: "test replacement",
    internalSummary: "exact replacement regression",
    rollback: { strategy: "runner-backup" },
    targets: [{ path: target, beforeSha256, afterSha256, replacements: [{ old: "before", new: "after", count: 1 }] }],
    workflow: { files: [{ path: target, includes: ["after"] }] },
  };
}

function preservationSnapshot() {
  return {
    root: "/www/wwwroot/walangx.cn",
    pointers: { current: "release-a" },
    files: {
      server: { hash: hash("server"), bytes: 6 },
      entry: { hash: hash("entry"), bytes: 70, html: '<link href="/bg.css?v=1"><link href="/assets/index-old.css">' },
      runtimeData: { "server/data/jobs.json": { type: "file", sha256: hash("jobs") } },
      dist: {
        "dist/index.html": { type: "file", sha256: hash("entry") },
        "dist/assets/index-old.js": { type: "file", sha256: hash("historical-js") },
      },
      unrelated: { "config/runtime.js": { type: "file", sha256: hash("config") } },
      releases: { ".releases/release-a/release-id": { type: "file", sha256: hash("release-a") } },
    },
    releaseRecords: [{ id: "historical-report", status: "verified", sha256: hash("historical-record") }],
    absentPaths: ["server/routes/ui-theme.js"],
  };
}

describe("deployment contract", () => {
  it("rejects hash-only declarations and prohibited dist targets", () => {
    const parsed = parsePatch([
      "# precision-patch: v1",
      "# source-agent: test",
      "# change-scope: test",
      "# user-summary: test",
      "# internal-summary: test",
      "# target: app.js",
      "# expected-sha256: " + hash("before"),
      "# target: dist/index.html",
      "# expected-sha256: dist/index.html " + hash("before"),
    ].join("\n"));
    expect(parsed.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("malformed target-qualified expected-sha256"),
      expect.stringContaining("dist/index.html: prohibited"),
    ]));
  });

  it("requires exact replacement metadata and renders a canonical patch", () => {
    const manifest = manifestFor();
    expect(validateManifest(manifest)).toEqual([]);
    const patch = renderPrecisionPatch(manifest);
    expect(parsePatch(patch).errors).toEqual([]);
    expect(patch).toContain("# expected-replacements: 1");
    expect(patch).toContain("# expected-sha256: app.js ");
  });

  it("validates runner identity, target before hash, and reviewed patch equality", () => {
    const manifest = manifestFor();
    const patch = renderPrecisionPatch(manifest);
    const result = validateDeployment({
      patchText: patch,
      runnerText: fs.readFileSync(".tmp/live-runner-baseline", "utf8"),
      inventory: { "app.js": { type: "file", sha256: manifest.targets[0].beforeSha256 } },
      manifest,
      requiredTargets: ["app.js"],
    });
    expect(result.pass).toBe(true);
    expect(result.runnerSha256).toBe(RUNNER_SHA256);
    expect(result.replacementTotal).toBe(1);
  });

  it("allows only explicitly declared release artifacts", () => {
    const before = preservationSnapshot();
    const after = structuredClone(before);
    const releaseId = "release-b";
    const expected = `.releases/${releaseId}/release-id`;
    after.pointers.current = releaseId;
    after.files.releases[expected] = { type: "file", sha256: hash(releaseId) };
    after.files.releases[`.releases/${releaseId}/unexpected`] = { type: "file", sha256: hash("unexpected") };

    let result = comparePreservation(before, after, {
      allowNewRelease: true,
      releaseId,
      expectedReleasePaths: [expected],
    });
    expect(result.pass).toBe(false);
    expect(result.errors).toContain(`unexpected release artifacts: .releases/${releaseId}/unexpected`);

    delete after.files.releases[`.releases/${releaseId}/unexpected`];
    result = comparePreservation(before, after, {
      allowNewRelease: true,
      releaseId,
      expectedReleasePaths: [expected],
    });
    expect(result.pass).toBe(true);
  });

  it("validates ABSENT target creation content and resulting hash", () => {
    const target = "server/routes/ui-theme.js";
    const createContent = "export default 1;\n";
    const manifest = {
      protocol: "precision-replacements-v1",
      sourceAgent: "test-agent",
      changeScope: "absent target creation",
      userSummary: "create absent target",
      internalSummary: "exact absent target regression",
      rollback: { strategy: "runner-backup" },
      targets: [{
        path: target,
        beforeSha256: "ABSENT",
        afterSha256: hash(createContent),
        createContent,
        replacements: [],
      }],
      workflow: { files: [{ path: target, includes: ["export default 1;"] }] },
    };
    const patch = renderPrecisionPatch(manifest);
    const result = validateDeployment({
      patchText: patch,
      runnerText: fs.readFileSync(".tmp/live-runner-baseline", "utf8"),
      inventory: { [target]: { absent: true } },
      manifest,
      requiredTargets: [target],
    });
    expect(result.pass).toBe(true);
    expect(result.replacementTotal).toBe(0);
    expect(patch).toContain(`# expected-sha256: ${target} ABSENT`);
  });
});

describe("production preservation evidence", () => {
  it("passes an unchanged complete inventory", () => {
    const before = preservationSnapshot();
    expect(comparePreservation(before, structuredClone(before)).pass).toBe(true);
  });

  it("detects runtime data mutation, historical record drift, deleted-file resurrection, and CSS removal", () => {
    const before = preservationSnapshot();
    const after = structuredClone(before);
    after.files.runtimeData["server/data/jobs.json"].sha256 = hash("mutated");
    after.releaseRecords[0].sha256 = hash("changed-history");
    after.absentPaths = [];
    after.files.entry.html = '<link href="/assets/index-new.css">';
    const result = comparePreservation(before, after);
    expect(result.pass).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      "preservation drift: runtimeData",
      "historical release records changed or removed",
      "previously absent paths were created",
      "production-only stylesheet link removed",
    ]));
  });

  it("rejects static asset additions even when a release is allowed", () => {
    const before = preservationSnapshot();
    const after = structuredClone(before);
    after.files.dist["dist/assets/unexpected.js"] = { type: "file", sha256: hash("unexpected") };
    const result = comparePreservation(before, after, { allowNewRelease: true });
    expect(result.pass).toBe(false);
    expect(result.errors).toContain("static files added during deployment");
  });

  it("rejects incomplete legacy baselines instead of claiming preservation", () => {
    const result = comparePreservation({ root: "/www/wwwroot/walangx.cn", files: {} }, { root: "/www/wwwroot/walangx.cn", files: {} });
    expect(result.pass).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining(["baseline coverage missing: runtimeData"]));
  });
});
