import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createSubscriptionPaymentOrder, recreateSubscriptionPaymentOrder,
  findPaymentOrder, listUserPaymentOrders, saveSubscriptionProducts,
} from "../services/subscription-payment-service.js";

const user = { id: "payment-owner", credits: 73, roles: ["user"] };
const products = [
  { id: "member_trial", name: "体验票", type: "membership", trial: true, priceFen: 590, grant: { membershipDays: 3 } },
  { id: "points_a", name: "积分包甲", type: "points", priceFen: 1990, grant: { permanentCredits: 200 } },
  { id: "points_b", name: "积分包乙", type: "points", priceFen: 9990, grant: { permanentCredits: 1000 } },
];

function fixture() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-payment-idempotency-"));
  saveSubscriptionProducts(dataDir, products, "test-admin");
  const userStore = { findById: vi.fn(id => String(id) === user.id ? { ...user } : null), update: vi.fn(() => { throw new Error("Creation must not grant benefits"); }) };
  const base = { dataDir, user, userStore, skuId: "points_a", method: "wechat", payserverBaseUrl: "https://payment.fixture.invalid", payserverAppId: "fixture-app", publicAppUrl: "https://app.fixture.invalid" };
  return { dataDir, base, userStore, dispose: () => fs.rmSync(dataDir, { recursive: true, force: true }) };
}

function success(number, method = "wechat") {
  return { ok: true, status: 200, text: async () => JSON.stringify({ data: { uid: `remote-${number}`, sched_price: 1990, sched_pay_type: method, expires_in: 600, qr_image_url: `https://payment.fixture.invalid/qr/${number}.png` } }) };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

async function providerStarted(mock, count = 1) {
  for (let turn = 0; turn < 12 && mock.mock.calls.length < count; turn += 1) await Promise.resolve();
  expect(mock).toHaveBeenCalledTimes(count);
}

describe("payment creation request idempotency without real network", () => {
  it("merges simultaneous requests with the same user, directory and key into one provider call", async () => {
    const f = fixture(), remote = deferred();
    const fetchImpl = vi.fn(() => remote.promise);
    try {
      const options = { ...f.base, fetchImpl, idempotencyKey: "same-user-request" };
      const first = createSubscriptionPaymentOrder(options);
      const second = createSubscriptionPaymentOrder(options);
      await providerStarted(fetchImpl);
      remote.resolve(success(1));
      const [a, b] = await Promise.all([first, second]);
      expect(a).toEqual(b);
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(1);
      expect((await createSubscriptionPaymentOrder(options)).id).toBe(a.id);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("rejects a different product or payment channel while the key is in flight and after it commits", async () => {
    const f = fixture(), remote = deferred();
    const fetchImpl = vi.fn(() => remote.promise);
    try {
      const options = { ...f.base, fetchImpl, idempotencyKey: "binding-key" };
      const first = createSubscriptionPaymentOrder(options);
      await providerStarted(fetchImpl);
      for (const patch of [{ skuId: "points_b" }, { method: "alipay" }])
        await expect(createSubscriptionPaymentOrder({ ...options, ...patch })).rejects.toMatchObject({ status: 409, code: "PAYMENT_IDEMPOTENCY_CONFLICT" });
      remote.resolve(success(1)); await first;
      for (const patch of [{ skuId: "points_b" }, { method: "alipay" }])
        await expect(createSubscriptionPaymentOrder({ ...options, ...patch })).rejects.toMatchObject({ code: "PAYMENT_IDEMPOTENCY_CONFLICT" });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it("retains both records when different-key provider replies finish in the reverse order", async () => {
    const f = fixture(), firstRemote = deferred(), secondRemote = deferred();
    const fetchImpl = vi.fn().mockImplementationOnce(() => firstRemote.promise).mockImplementationOnce(() => secondRemote.promise);
    try {
      const a = createSubscriptionPaymentOrder({ ...f.base, fetchImpl, idempotencyKey: "request-a" });
      const b = createSubscriptionPaymentOrder({ ...f.base, fetchImpl, idempotencyKey: "request-b", skuId: "points_b" });
      await providerStarted(fetchImpl, 2);
      secondRemote.resolve(success(2)); const second = await b;
      firstRemote.resolve(success(1)); const first = await a;
      expect(listUserPaymentOrders(f.dataDir, user.id).map(order => order.id).sort()).toEqual([first.id, second.id].sort());
      expect(findPaymentOrder(f.dataDir, first.id).skuId).toBe("points_a");
      expect(findPaymentOrder(f.dataDir, second.id).skuId).toBe("points_b");
    } finally { f.dispose(); }
  });

  it("keeps the same key separate across different owners and data directories", async () => {
    const a = fixture(), b = fixture();
    let count = 0;
    const fetchImpl = vi.fn(async () => success(++count));
    try {
      const orders = await Promise.all([
        createSubscriptionPaymentOrder({ ...a.base, fetchImpl, idempotencyKey: "shared-name" }),
        createSubscriptionPaymentOrder({ ...a.base, user: { ...user, id: "other-owner" }, fetchImpl, idempotencyKey: "shared-name" }),
        createSubscriptionPaymentOrder({ ...b.base, fetchImpl, idempotencyKey: "shared-name" }),
      ]);
      expect(new Set(orders.map(order => order.id)).size).toBe(3);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(listUserPaymentOrders(a.dataDir, user.id)).toHaveLength(1);
      expect(listUserPaymentOrders(a.dataDir, "other-owner")).toHaveLength(1);
    } finally { a.dispose(); b.dispose(); }
  });

  it("releases a failed in-flight request so an explicit retry can succeed", async () => {
    const f = fixture();
    const fetchImpl = vi.fn().mockRejectedValueOnce(new Error("fixture failure")).mockResolvedValueOnce(success(2));
    try {
      const options = { ...f.base, fetchImpl, idempotencyKey: "retry-failure" };
      await expect(createSubscriptionPaymentOrder(options)).rejects.toMatchObject({ code: "PAYSERVER_UNAVAILABLE" });
      expect((await createSubscriptionPaymentOrder(options)).status).toBe("pending");
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally { f.dispose(); }
  });
});

describe("payment QR refresh idempotency binds the original order", () => {
  it("merges concurrent refreshes and reuses a committed replacement after a lost response", async () => {
    const f = fixture(), replacementRemote = deferred();
    const fetchImpl = vi.fn(async () => success("original"));
    try {
      const original = await createSubscriptionPaymentOrder({ ...f.base, fetchImpl, idempotencyKey: "original-key" });
      fetchImpl.mockClear();
      fetchImpl.mockImplementation(url => String(url).endsWith("/cancel") ? Promise.resolve({ ok: true, status: 200, text: async () => "{}" }) : replacementRemote.promise);
      const options = { ...f.base, fetchImpl, orderId: original.id, idempotencyKey: "refresh-stable-key" };
      const a = recreateSubscriptionPaymentOrder(options), b = recreateSubscriptionPaymentOrder(options);
      await providerStarted(fetchImpl, 2);
      replacementRemote.resolve(success("replacement"));
      const [first, second] = await Promise.all([a, b]);
      expect(first).toEqual(second);
      expect(first.id).not.toBe(original.id);
      expect(findPaymentOrder(f.dataDir, original.id).status).toBe("canceled");
      expect(findPaymentOrder(f.dataDir, first.id).refreshSourceOrderId).toBe(original.id);
      const replay = await recreateSubscriptionPaymentOrder(options);
      expect(replay.id).toBe(first.id);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(2);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("rejects rebinding a refresh key to another original order and another owner", async () => {
    const f = fixture(); let number = 0;
    const fetchImpl = vi.fn(async url => String(url).endsWith("/cancel") ? { ok: true, status: 200, text: async () => "{}" } : success(++number));
    try {
      const a = await createSubscriptionPaymentOrder({ ...f.base, fetchImpl, idempotencyKey: "source-a" });
      const b = await createSubscriptionPaymentOrder({ ...f.base, fetchImpl, idempotencyKey: "source-b" });
      await recreateSubscriptionPaymentOrder({ ...f.base, fetchImpl, orderId: a.id, idempotencyKey: "bound-refresh" });
      const callsBefore = fetchImpl.mock.calls.length;
      await expect(recreateSubscriptionPaymentOrder({ ...f.base, fetchImpl, orderId: b.id, idempotencyKey: "bound-refresh" })).rejects.toMatchObject({ code: "PAYMENT_IDEMPOTENCY_CONFLICT" });
      await expect(recreateSubscriptionPaymentOrder({ ...f.base, fetchImpl, user: { ...user, id: "other-owner" }, orderId: a.id, idempotencyKey: "bound-refresh" })).rejects.toMatchObject({ code: "PAYMENT_ORDER_NOT_FOUND" });
      expect(fetchImpl).toHaveBeenCalledTimes(callsBefore);
    } finally { f.dispose(); }
  });

  it("retains legacy refresh behavior when the client does not supply a key", async () => {
    const f = fixture(); let number = 0;
    const fetchImpl = vi.fn(async url => String(url).endsWith("/cancel") ? { ok: true, status: 200, text: async () => "{}" } : success(++number));
    try {
      const original = await createSubscriptionPaymentOrder({ ...f.base, fetchImpl });
      const a = await recreateSubscriptionPaymentOrder({ ...f.base, fetchImpl, orderId: original.id, now: Date.now() });
      const b = await recreateSubscriptionPaymentOrder({ ...f.base, fetchImpl, orderId: original.id, now: Date.now() + 1 });
      expect(a.id).not.toBe(b.id);
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(3);
    } finally { f.dispose(); }
  });
});
