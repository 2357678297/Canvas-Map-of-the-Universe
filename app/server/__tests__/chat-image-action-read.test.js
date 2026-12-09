import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { createChatImageActionStore, CHAT_IMAGE_ACTION_TTL_MS } from "../services/chat-image-actions.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const realFetch = globalThis.fetch;
const blockedFetch = vi.fn(async () => { throw new Error("Unexpected network request in task metadata read test"); });
let server;
let store;
let users;
let owner;
let other;
let ownerToken;
let otherToken;

function snapshotFiles(dir = process.env.DATA_DIR) {
  const snapshot = {};
  const visit = current => {
    for (const name of fs.readdirSync(current).sort()) {
      const file = path.join(current, name);
      if (fs.statSync(file).isDirectory()) visit(file);
      else snapshot[path.relative(dir, file)] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    }
  };
  visit(dir);
  return snapshot;
}

function recordPaths(action) {
  const name = value => createHash("sha256").update(String(value)).digest("hex").slice(0, 32) + ".json";
  const root = path.join(process.env.DATA_DIR, "chat-image-actions");
  return [path.join(root, name(action.userId)), path.join(root, "history", name(action.userId), name(action.id) + ".json")];
}

function patchFixture(action, patch) {
  const next = { ...action, ...patch };
  for (const file of recordPaths(action)) fs.writeFileSync(file, JSON.stringify(next));
  return next;
}

async function read(route, token = ownerToken) {
  const before = snapshotFiles();
  const response = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: server.address().port, path: route, method: "GET",
      headers: token ? { Authorization: "Bearer " + token } : {},
    }, res => {
      let data = "";
      res.on("data", chunk => { data += chunk; });
      res.on("end", () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch (error) { reject(error); } });
    });
    req.on("error", reject);
    req.end();
  });
  expect(snapshotFiles()).toEqual(before);
  expect(users.findById(owner.id).credits).toBe(73);
  expect(users.findById(other.id).credits).toBe(41);
  return response;
}

describe("chat image action recovery: authenticated read-only app routes", () => {
  beforeAll(async () => {
    // Install the default-deny network mock before loading the production app.
    globalThis.fetch = blockedFetch;
    const app = (await import("../server.js")).default;
    const { createCollection } = await import("../crypto/store.js");
    const { generateAccessToken } = await import("../auth/jwt.js");
    users = createCollection("users");
    owner = users.insert({ id: "read-owner", name: "Owner", roles: ["user"], credits: 73, emailVerified: true });
    other = users.insert({ id: "read-other", name: "Other", roles: ["user"], credits: 41, emailVerified: true });
    ownerToken = generateAccessToken(owner.id, ["user"]);
    otherToken = generateAccessToken(other.id, ["user"]);
    store = createChatImageActionStore(process.env.DATA_DIR);
    server = await new Promise(resolve => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
  });
  afterEach(() => { expect(blockedFetch).not.toHaveBeenCalled(); });
  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    globalThis.fetch = realFetch;
  });

  it("requires authentication on both lookup routes", async () => {
    expect((await read("/api/chat/image-actions/current", "")).status).toBe(401);
    expect((await read("/api/chat/image-actions/not-found", "")).status).toBe(401);
    expect((await read("/api/chat/image-actions/current", "invalid-jwt")).status).toBe(401);
  });

  it("returns current ready metadata and its exact historical ID only to its owner", async () => {
    const draft = store.saveGenerateDraft(owner.id, { message: "画一只猫，16:9" });
    const current = await read("/api/chat/image-actions/current");
    expect(current).toMatchObject({ status: 200, body: { ok: true, action: {
      id: draft.id, actionId: draft.id, taskId: "", status: "confirmation_required", source: "chat-image-action", ratio: "16:9",
    } } });
    expect((await read("/api/chat/image-actions/" + draft.id)).body.action).toEqual(current.body.action);
    expect((await read("/api/chat/image-actions/" + draft.id, otherToken)).status).toBe(404);
    expect((await read("/api/chat/image-actions/current", otherToken)).status).toBe(404);
  });

  it("recovers submitted history after a newer task becomes current", async () => {
    const draft = store.saveGenerateDraft(owner.id, { message: "生成一张咖啡图" });
    store.markSubmitted(draft, { taskId: "existing-generation-task", jobId: "existing-job" });
    const newer = store.saveGenerateDraft(owner.id, { message: "生成一张茶杯图" });
    const restored = await read("/api/chat/image-actions/" + draft.id);
    expect(restored).toMatchObject({ status: 200, body: { action: {
      id: draft.id, actionId: draft.id, taskId: "existing-generation-task", jobId: "existing-job", status: "submitted", editable: false,
    } } });
    expect((await read("/api/chat/image-actions/current")).body.action.id).toBe(newer.id);
    expect((await read("/api/chat/image-actions/" + draft.id, otherToken)).status).toBe(404);
  });

  it("returns cancellation and submission-in-progress without replaying either state", async () => {
    const cancelled = store.saveGenerateDraft(owner.id, { message: "画一只鸟" });
    store.cancel(owner.id, cancelled.id);
    expect((await read("/api/chat/image-actions/" + cancelled.id)).body.action.status).toBe("cancelled");
    const submitting = store.saveGenerateDraft(owner.id, { message: "画一只狗" });
    store.claim(owner.id, submitting.id);
    expect((await read("/api/chat/image-actions/" + submitting.id)).body.action.status).toBe("submitting");
  });

  it("rejects absent, overlong and invalid IDs", async () => {
    for (const id of ["missing-action", "x".repeat(181), "invalid%2Fid"]) {
      expect((await read("/api/chat/image-actions/" + id)).status).toBe(404);
    }
  });

  it("returns 404 for expired current/history records while preserving both files", async () => {
    const expiredStore = createChatImageActionStore(process.env.DATA_DIR, { now: () => Date.now() - CHAT_IMAGE_ACTION_TTL_MS - 10000 });
    const expired = expiredStore.saveGenerateDraft(owner.id, { message: "已过期任务" });
    expect((await read("/api/chat/image-actions/current")).status).toBe(404);
    expect((await read("/api/chat/image-actions/" + expired.id)).status).toBe(404);
    for (const file of recordPaths(expired)) expect(fs.existsSync(file)).toBe(true);
  });

  it("exposes safe inputs and task IDs without private record fields or raw image data", async () => {
    const draft = store.saveDraft(owner.id, { message: "编辑图片", images: [PNG], ready: true });
    patchFixture(draft, { upstreamKey: "private-upstream-key", internalReservationId: "private-reservation", images: [
      { ...draft.images[0], url: PNG, previewUrl: PNG },
      { assetId: "own-asset", name: "own image", url: "/api/canvas/images/own-asset", previewUrl: "/api/canvas/images/own-asset/preview" },
    ] });
    const response = await read("/api/chat/image-actions/" + draft.id);
    expect(response.status).toBe(200);
    expect(response.body.action.inputs[0]).toMatchObject({ url: "", previewUrl: "" });
    expect(response.body.action.inputs[1]).toMatchObject({ assetId: "own-asset", url: "/api/canvas/images/own-asset", previewUrl: "/api/canvas/images/own-asset/preview" });
    const output = JSON.stringify(response.body);
    for (const privateValue of ["userId", "upstreamKey", "private-upstream-key", "internalReservationId", "private-reservation", "base64", PNG]) expect(output).not.toContain(privateValue);
  });

  it("rejects legacy canvas bindings without returning or changing those records", async () => {
    for (const patch of [
      { projectId: "old-project" }, { frameId: "old-frame" }, { nodeId: "old-node" }, { cardIds: ["old-card"] },
      { workspace: { operationNodeId: "old-operation" } }, { workspace: { ownedNodeIds: ["old-node"] } },
      { canvas: { resultCardIds: ["old-result"] } },
    ]) {
      const draft = store.saveGenerateDraft(owner.id, { message: "旧画布任务" });
      patchFixture(draft, patch);
      expect((await read("/api/chat/image-actions/" + draft.id)).status).toBe(404);
      expect((await read("/api/chat/image-actions/current")).status).toBe(404);
    }
  });
});
