import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createSubscriptionPaymentOrder, refreshPaymentOrder, cancelPaymentOrder,
  recreateSubscriptionPaymentOrder, findPaymentOrder,
  listUserPaymentOrders, saveSubscriptionProducts,
} from "../services/subscription-payment-service.js";

const providerUrl = "https://payment.fixture.invalid";
const appId = "fixture-app";
const user = { id: "verification-owner", credits: 73, roles: ["user"] };
const products = [
  { id: "member_trial", name: "体验票", type: "membership", priceFen: 590, grant: { membershipDays: 3 } },
  { id: "verification_points", name: "校验积分包", type: "points", priceFen: 1990, grant: { permanentCredits: 200 } },
];
const copy = value => JSON.parse(JSON.stringify(value));

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
}

function snapshotFiles(dataDir) {
  const files = {};
  function visit(directory, relative = "") {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = path.join(relative, entry.name), fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(fullPath, name);
      else files[name] = fs.readFileSync(fullPath).toString("base64");
    }
  }
  visit(dataDir);
  return files;
}

function fixture() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-payment-verification-"));
  saveSubscriptionProducts(dataDir, products, "fixture-admin");
  const users = new Map([[user.id, copy(user)]]);
  const persistUsers = () => fs.writeFileSync(path.join(dataDir, "fixture-users.json"), JSON.stringify([...users.values()]), "utf8");
  persistUsers();
  const userStore = {
    findById: vi.fn(id => users.has(String(id)) ? copy(users.get(String(id))) : null),
    update: vi.fn((id, updates) => {
      const current = users.get(String(id));
      if (!current) return null;
      const updated = { ...current, ...copy(updates) };
      users.set(String(id), updated);
      persistUsers();
      return copy(updated);
    }),
  };
  const base = {
    dataDir, user: copy(user), userStore, skuId: "verification_points", method: "alipay",
    payserverBaseUrl: providerUrl, payserverAppId: appId, publicAppUrl: "https://app.fixture.invalid",
  };
  const state = () => ({ files: snapshotFiles(dataDir), users: copy([...users.values()]), orders: listUserPaymentOrders(dataDir, user.id) });
  return {
    dataDir, base, users, userStore, state,
    assertUnchanged(before) {
      expect(state()).toEqual(before);
      expect(userStore.update).not.toHaveBeenCalled();
      expect(users.get(user.id).credits).toBe(user.credits);
    },
    dispose: () => fs.rmSync(dataDir, { recursive: true, force: true }),
  };
}

function creationData(request, patch = {}) {
  const body = JSON.parse(request.body);
  return {
    uid: "fixture-remote-order", app_id: appId,
    pre_order: { number: body.number, price: body.price },
    sched_price: body.price, sched_pay_type: "alipay", status: 1, expires_in: 600,
    qr_image_url: "/qr/fixture.png", ...patch,
  };
}

async function createdFixture(options = {}) {
  const f = fixture();
  try {
    const fetchImpl = vi.fn(async (_url, request) => response({ code: 0, data: creationData(request, options.remote || {}) }));
    const order = await createSubscriptionPaymentOrder({ ...f.base, ...options.create, fetchImpl });
    return { ...f, order, local: findPaymentOrder(f.dataDir, order.id), creationFetch: fetchImpl };
  } catch (error) {
    f.dispose();
    throw error;
  }
}

function fullOrder(local) {
  return {
    uid: local.payOrderUid, app_id: appId,
    pre_order: { number: local.number, price: local.listPriceFen },
    sched_price: local.schedPriceFen, sched_pay_type: local.method, status: 2,
    pay_record: { uid: "fixture-payment-record", timestamp: "2026-10-09T04:05:06.000Z" },
  };
}

function refreshStub(local, getFullResponse) {
  return vi.fn(async (url, options) => {
    expect(options.method || "GET").toBe("GET");
    const pathname = new URL(url).pathname;
    if (pathname === `/api/v1/order/${encodeURIComponent(local.payOrderUid)}/status`) return response({ code: 0, data: 2 });
    if (pathname === `/api/v1/order/${encodeURIComponent(local.payOrderUid)}`) return getFullResponse();
    throw new Error(`Unexpected fixture request: ${url}`);
  });
}

function refreshOptions(f, fetchImpl) {
  return { ...f.base, orderId: f.order.id, userId: user.id, fetchImpl };
}

describe("PayServer creation contract without real network", () => {
  it.each(["alipay", "wechat"])("uses the Go query and integer-fen JSON contract for %s", async method => {
    const f = fixture();
    const fetchImpl = vi.fn(async (url, options) => {
      const parsed = new URL(url), body = JSON.parse(options.body);
      expect(parsed.origin).toBe(providerUrl);
      expect(parsed.pathname).toBe("/api/v1/order");
      expect(Object.fromEntries(parsed.searchParams)).toEqual({ appid: appId, method });
      expect(options.method).toBe("POST");
      expect(options.headers["Content-Type"]).toBe("application/json");
      expect(body.price).toBe(1990);
      expect(Number.isSafeInteger(body.price)).toBe(true);
      expect(body.number).toMatch(/^WX-/);
      expect(body.name).toBe("校验积分包");
      const external = JSON.parse(body.external);
      expect(external).toMatchObject({ user_id: user.id, sku_id: "verification_points" });
      expect(body.redirect_url).toBe(`https://app.fixture.invalid/payment/${external.local_order_id}`);
      return response({ code: 0, data: creationData(options, { sched_pay_type: method }) });
    });
    try {
      const order = await createSubscriptionPaymentOrder({ ...f.base, method, fetchImpl });
      const local = findPaymentOrder(f.dataDir, order.id);
      expect(order).toMatchObject({ method, status: "pending", listPriceFen: 1990, schedPriceFen: 1990 });
      expect(local.payAppId).toBe(appId);
      expect(order).not.toHaveProperty("payAppId");
      expect(listUserPaymentOrders(f.dataDir, user.id)[0]).not.toHaveProperty("payAppId");
      expect(local.number).toBe(JSON.parse(fetchImpl.mock.calls[0][1].body).number);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("accepts a slim creation response without optional app, pre-order or channel metadata", async () => {
    const f = fixture();
    const fetchImpl = vi.fn(async () => response({ code: 0, data: { uid: "slim-remote", sched_price: 1990, expires_in: 600 } }));
    try {
      const order = await createSubscriptionPaymentOrder({ ...f.base, fetchImpl });
      expect(order).toMatchObject({ method: "alipay", status: "pending", schedPriceFen: 1990 });
      expect(findPaymentOrder(f.dataDir, order.id)).toMatchObject({ payAppId: appId, payOrderUid: "slim-remote" });
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it.each([
    ["transport failure", () => { throw new Error("fixture network failure"); }, "PAYSERVER_UNAVAILABLE"],
    ["HTTP failure", () => response({ error: "fixture gateway failure" }, 502), "PAYSERVER_REQUEST_FAILED"],
    ["offline agent code", () => response({ code: 1, error: "no aviable agent" }), "PAY_AGENT_OFFLINE"],
    ["positive failure code with plausible data", request => response({ code: 8, message: "fixture rejected", data: creationData(request) }), "PAYSERVER_REQUEST_FAILED"],
  ])("writes no order or benefit after %s", async (_name, remoteResponse, code) => {
    const f = fixture(), before = f.state();
    const fetchImpl = vi.fn(async (_url, request) => remoteResponse(request));
    try {
      await expect(createSubscriptionPaymentOrder({ ...f.base, fetchImpl })).rejects.toMatchObject({ code });
      f.assertUnchanged(before);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it.each([
    ["missing UID", data => { delete data.uid; }],
    ["blank UID", data => { data.uid = "   "; }],
    ["numeric UID", data => { data.uid = 7; }],
    ["object UID", data => { data.uid = { uid: "fixture-remote-order" }; }],
    ["missing scheduled amount", data => { delete data.sched_price; }],
    ["fractional scheduled amount", data => { data.sched_price = 1990.5; }],
    ["numeric-string scheduled amount", data => { data.sched_price = "1990"; }],
    ["unsafe integer scheduled amount", data => { data.sched_price = Number.MAX_SAFE_INTEGER + 1; }],
    ["zero scheduled amount", data => { data.sched_price = 0; }],
    ["negative scheduled amount", data => { data.sched_price = -1990; }],
    ["wrong channel", data => { data.sched_pay_type = "wechat"; }],
    ["wrong merchant number", data => { data.pre_order.number = "another-merchant-number"; }],
    ["wrong pre-order price", data => { data.pre_order.price = 1991; }],
    ["fractional pre-order price", data => { data.pre_order.price = 1990.5; }],
    ["wrong app ID", data => { data.app_id = "another-app"; }],
  ])("rejects creation %s without local side effects", async (_name, mutate) => {
    const f = fixture(), before = f.state();
    const fetchImpl = vi.fn(async (_url, request) => {
      const data = creationData(request); mutate(data);
      return response({ code: 0, data });
    });
    try {
      await expect(createSubscriptionPaymentOrder({ ...f.base, fetchImpl })).rejects.toMatchObject({ code: "INVALID_PAYSERVER_ORDER" });
      f.assertUnchanged(before);
    } finally { f.dispose(); }
  });

  it("keeps a status-2 creation pending until complete payment verification", async () => {
    const f = await createdFixture({ remote: { status: 2 } });
    try {
      expect(f.order.status).toBe("pending");
      expect(f.users.get(user.id).credits).toBe(user.credits);
      expect(f.local).not.toHaveProperty("benefitAppliedAt");
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("retains empty static QR compatibility when dynamic QR is optional", async () => {
    const f = await createdFixture({ create: { requireDynamicQr: false }, remote: { qr_image_url: "", qr_data: "" } });
    try {
      expect(f.order).toMatchObject({ status: "pending", qrMode: "static", qrImageUrl: "", qrData: "" });
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(1);
      expect(f.creationFetch).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it.each([false, true])("cancels unusable strict QR and writes no order even when cancellation fails: %s", async cancelFails => {
    const f = fixture(), before = f.state();
    const fetchImpl = vi.fn(async (url, request) => {
      if (new URL(url).pathname.endsWith("/cancel")) {
        expect(request.method).toBe("POST");
        if (cancelFails) throw new Error("fixture cancel failure");
        return response({ code: 0 });
      }
      return response({ code: 0, data: creationData(request, { qr_image_url: "", qr_data: "" }) });
    });
    try {
      await expect(createSubscriptionPaymentOrder({ ...f.base, requireDynamicQr: true, fetchImpl })).rejects.toMatchObject({ code: "PAYSERVER_QR_UNAVAILABLE" });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(new URL(fetchImpl.mock.calls[1][0]).pathname).toBe("/api/v1/order/fixture-remote-order/cancel");
      f.assertUnchanged(before);
    } finally { f.dispose(); }
  });
});

describe("paid refresh verifies the complete Go order before applying benefits", () => {
  it("returns the granted order snapshot after the catalog changes without granting it again", async () => {
    const f = await createdFixture();
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: fullOrder(f.local) }));
    try {
      expect(f.order.grant).toEqual({ permanentCredits: 200 });
      saveSubscriptionProducts(f.dataDir, products.map(product => product.id === "verification_points"
        ? { ...product, grant: { permanentCredits: 999 } } : product), "fixture-admin");
      const paid = await refreshPaymentOrder(refreshOptions(f, fetchImpl));
      expect(paid.grant).toEqual({ permanentCredits: 200 });
      expect(f.users.get(user.id).credits).toBe(273);
      const afterPaid = f.state();
      expect((await refreshPaymentOrder(refreshOptions(f, fetchImpl))).grant).toEqual(paid.grant);
      expect(listUserPaymentOrders(f.dataDir, user.id)[0].grant).toEqual(paid.grant);
      expect(f.state()).toEqual(afterPaid);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(paid).not.toHaveProperty("payAppId");
      expect(paid).not.toHaveProperty("payOrderUid");
    } finally { f.dispose(); }
  });

  it.each(["alipay", "wechat"])("fetches status then the complete order and grants exactly once for %s", async method => {
    const f = await createdFixture({ create: { method }, remote: { sched_pay_type: method } });
    const remote = fullOrder(f.local);
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: remote }));
    try {
      const paid = await refreshPaymentOrder(refreshOptions(f, fetchImpl));
      expect(fetchImpl.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
        "/api/v1/order/fixture-remote-order/status", "/api/v1/order/fixture-remote-order",
      ]);
      expect(paid.status).toBe("paid");
      expect(paid).not.toHaveProperty("payAppId");
      expect(findPaymentOrder(f.dataDir, paid.id)).toMatchObject({
        status: "paid", paidAt: remote.pay_record.timestamp, payRecordUid: remote.pay_record.uid,
      });
      expect(f.users.get(user.id)).toMatchObject({ credits: 273, paymentGrantIds: [paid.id], purchaseSkuIds: ["verification_points"] });
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      const afterPaid = f.state();
      expect((await refreshPaymentOrder(refreshOptions(f, fetchImpl))).id).toBe(paid.id);
      expect(f.state()).toEqual(afterPaid);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it("grants once when two paid refreshes overlap and later repeat", async () => {
    const f = await createdFixture();
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: fullOrder(f.local) }));
    try {
      const results = await Promise.all([
        refreshPaymentOrder(refreshOptions(f, fetchImpl)), refreshPaymentOrder(refreshOptions(f, fetchImpl)),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(results[0].status).toBe("paid");
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      expect(f.users.get(user.id)).toMatchObject({ credits: 273, paymentGrantIds: [f.order.id] });
      const afterPaid = f.state(), calls = fetchImpl.mock.calls.length;
      await refreshPaymentOrder(refreshOptions(f, fetchImpl));
      expect(f.state()).toEqual(afterPaid);
      expect(fetchImpl).toHaveBeenCalledTimes(calls);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it.each([
    ["another merchant number", data => { data.pre_order.number = "other-merchant-number"; }, "INVALID_PAYSERVER_ORDER"],
    ["another remote UID", data => { data.uid = "other-remote-uid"; }, "INVALID_PAYSERVER_ORDER"],
    ["numeric remote UID", data => { data.uid = 7; }, "INVALID_PAYSERVER_ORDER"],
    ["another app ID", data => { data.app_id = "other-app"; }, "INVALID_PAYSERVER_ORDER"],
    ["unpaid full status", data => { data.status = 1; }, "INVALID_PAYSERVER_ORDER"],
    ["missing UID", data => { delete data.uid; }, "INVALID_PAYSERVER_ORDER"],
    ["missing app ID", data => { delete data.app_id; }, "INVALID_PAYSERVER_ORDER"],
    ["missing pre-order", data => { delete data.pre_order; }, "INVALID_PAYSERVER_ORDER"],
    ["missing merchant number", data => { delete data.pre_order.number; }, "INVALID_PAYSERVER_ORDER"],
    ["missing scheduled price", data => { delete data.sched_price; }, "INVALID_PAYSERVER_ORDER"],
    ["missing channel", data => { delete data.sched_pay_type; }, "INVALID_PAYSERVER_ORDER"],
    ["missing full status", data => { delete data.status; }, "INVALID_PAYSERVER_ORDER"],
    ["fractional scheduled price", data => { data.sched_price = 1990.5; }, "INVALID_PAYSERVER_ORDER"],
    ["numeric-string scheduled price", data => { data.sched_price = "1990"; }, "INVALID_PAYSERVER_ORDER"],
    ["unsafe scheduled price", data => { data.sched_price = Number.MAX_SAFE_INTEGER + 1; }, "INVALID_PAYSERVER_ORDER"],
    ["different scheduled price", data => { data.sched_price = 1991; }, "PAYMENT_AMOUNT_MISMATCH"],
    ["different original price", data => { data.pre_order.price = 1991; }, "PAYMENT_AMOUNT_MISMATCH"],
    ["different valid channel", data => { data.sched_pay_type = "wechat"; }, "PAYMENT_METHOD_MISMATCH"],
  ])("rejects %s with zero file, user or credit changes", async (_name, mutate, code) => {
    const f = await createdFixture(), before = f.state(), remote = fullOrder(f.local);
    mutate(remote);
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: remote }));
    try {
      await expect(refreshPaymentOrder(refreshOptions(f, fetchImpl))).rejects.toMatchObject({ code });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      f.assertUnchanged(before);
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe("pending");
    } finally { f.dispose(); }
  });

  it.each([
    ["status-only full response", () => response({ code: 0, data: 2 }), "INVALID_PAYSERVER_ORDER"],
    ["full API failure", () => response({ code: 1, error: "fixture full order unavailable" }, 503), "PAYSERVER_REQUEST_FAILED"],
    ["full API transport failure", () => { throw new Error("fixture full order connection failure"); }, "PAYSERVER_UNAVAILABLE"],
  ])("does not grant when the initial paid status is followed by %s", async (_name, getFullResponse, code) => {
    const f = await createdFixture(), before = f.state();
    const fetchImpl = refreshStub(f.local, getFullResponse);
    try {
      await expect(refreshPaymentOrder(refreshOptions(f, fetchImpl))).rejects.toMatchObject({ code });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      f.assertUnchanged(before);
    } finally { f.dispose(); }
  });

  it("accepts Go full responses without optional pre-order price and pay-record metadata", async () => {
    const f = await createdFixture(), remote = fullOrder(f.local);
    delete remote.pre_order.price; delete remote.pay_record;
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: remote }));
    try {
      expect((await refreshPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("paid");
      expect(f.users.get(user.id).credits).toBe(273);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it("checks the scheduled amount independently of a valid original catalog price", async () => {
    const f = await createdFixture({ remote: { sched_price: 1989 } });
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: fullOrder(f.local) }));
    try {
      expect(f.local).toMatchObject({ listPriceFen: 1990, schedPriceFen: 1989 });
      expect((await refreshPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("paid");
      expect(f.users.get(user.id).credits).toBe(273);
    } finally { f.dispose(); }
  });

  it("verifies legacy orders without a saved app binding", async () => {
    const f = await createdFixture();
    const orderPath = path.join(f.dataDir, "payment-orders.json");
    const orders = JSON.parse(fs.readFileSync(orderPath, "utf8"));
    delete orders[0].payAppId;
    fs.writeFileSync(orderPath, JSON.stringify(orders), "utf8");
    const remote = fullOrder(f.local); delete remote.app_id;
    const fetchImpl = refreshStub(f.local, () => response({ code: 0, data: remote }));
    try {
      expect((await refreshPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("paid");
      expect(f.users.get(user.id).credits).toBe(273);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });
});

function cancelStub(local, payload) {
  return vi.fn(async (url, options) => {
    expect(new URL(url).pathname).toBe(`/api/v1/order/${encodeURIComponent(local.payOrderUid)}/cancel`);
    expect(options.method).toBe("POST");
    return response(payload);
  });
}

function recreateOptions(f, fetchImpl) {
  return { ...f.base, orderId: f.order.id, idempotencyKey: "verification-recreate-request", fetchImpl };
}

function replacementStub(local, cancelPayload) {
  return vi.fn(async (url, options) => {
    const parsed = new URL(url);
    expect(options.method).toBe("POST");
    if (parsed.pathname === `/api/v1/order/${encodeURIComponent(local.payOrderUid)}/cancel`) return response(cancelPayload);
    expect(parsed.pathname).toBe("/api/v1/order");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ appid: appId, method: local.method });
    const request = JSON.parse(options.body);
    expect(request.number).not.toBe(local.number);
    expect(request.price).toBe(local.listPriceFen);
    expect(JSON.parse(request.external).local_order_id).not.toBe(local.id);
    return response({ code: 0, data: creationData(options, { uid: "fixture-remote-replacement", sched_pay_type: local.method }) });
  });
}

describe("cancel and QR recreation verify the provider result before replacing an order", () => {
  it.each(["cancel", "recreate"])("stops %s when the provider reports paid and leaves fulfillment to verified refresh", async operation => {
    const f = await createdFixture(), before = f.state();
    const fetchImpl = cancelStub(f.local, { code: 0, data: fullOrder(f.local) });
    try {
      const action = operation === "cancel"
        ? cancelPaymentOrder(refreshOptions(f, fetchImpl))
        : recreateSubscriptionPaymentOrder(recreateOptions(f, fetchImpl));
      await expect(action).rejects.toMatchObject({ status: 409, code: "PAYMENT_ALREADY_PAID" });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      f.assertUnchanged(before);
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(1);

      const paidFetch = refreshStub(f.local, () => response({ code: 0, data: fullOrder(f.local) }));
      expect((await refreshPaymentOrder(refreshOptions(f, paidFetch))).status).toBe("paid");
      expect(f.users.get(user.id)).toMatchObject({ credits: 273, paymentGrantIds: [f.order.id] });
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      const afterPaid = f.state();
      await refreshPaymentOrder(refreshOptions(f, paidFetch));
      expect(f.state()).toEqual(afterPaid);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      expect(paidFetch).toHaveBeenCalledTimes(2);
    } finally { f.dispose(); }
  });

  it.each([
    ["provider still pending", data => { data.status = 1; }, "PAYMENT_CANCEL_NOT_CONFIRMED"],
    ["another remote UID", data => { data.uid = "another-remote-order"; }, "INVALID_PAYSERVER_ORDER"],
    ["another merchant number", data => { data.pre_order.number = "another-merchant-number"; }, "INVALID_PAYSERVER_ORDER"],
    ["another app ID", data => { data.app_id = "another-app"; }, "INVALID_PAYSERVER_ORDER"],
    ["different scheduled amount", data => { data.sched_price = 1991; }, "PAYMENT_AMOUNT_MISMATCH"],
    ["different original price", data => { data.pre_order.price = 1991; }, "PAYMENT_AMOUNT_MISMATCH"],
    ["different channel", data => { data.sched_pay_type = "wechat"; }, "PAYMENT_METHOD_MISMATCH"],
    ["invalid status 5", data => { data.status = 5; }, "INVALID_PAYSERVER_ORDER"],
    ["missing status", data => { delete data.status; }, "INVALID_PAYSERVER_ORDER"],
    ["string status", data => { data.status = "4"; }, "INVALID_PAYSERVER_ORDER"],
    ["missing UID", data => { delete data.uid; }, "INVALID_PAYSERVER_ORDER"],
    ["missing app ID", data => { delete data.app_id; }, "INVALID_PAYSERVER_ORDER"],
    ["missing pre-order", data => { delete data.pre_order; }, "INVALID_PAYSERVER_ORDER"],
    ["missing merchant number", data => { delete data.pre_order.number; }, "INVALID_PAYSERVER_ORDER"],
    ["missing amount", data => { delete data.sched_price; }, "INVALID_PAYSERVER_ORDER"],
    ["missing channel", data => { delete data.sched_pay_type; }, "INVALID_PAYSERVER_ORDER"],
    ["fractional amount", data => { data.sched_price = 1990.5; }, "INVALID_PAYSERVER_ORDER"],
    ["numeric-string amount", data => { data.sched_price = "1990"; }, "INVALID_PAYSERVER_ORDER"],
    ["numeric-string original price", data => { data.pre_order.price = "1990"; }, "INVALID_PAYSERVER_ORDER"],
    ["only a status field", data => { for (const key of Object.keys(data)) if (key !== "status") delete data[key]; }, "INVALID_PAYSERVER_ORDER"],
    ["only a UID field", data => { for (const key of Object.keys(data)) if (key !== "uid") delete data[key]; }, "INVALID_PAYSERVER_ORDER"],
  ])("does not write or create a replacement after cancel reports %s", async (_name, mutate, code) => {
    const f = await createdFixture(), before = f.state(), remote = fullOrder(f.local);
    remote.status = 4;
    mutate(remote);
    const fetchImpl = cancelStub(f.local, { code: 0, data: remote });
    try {
      await expect(recreateSubscriptionPaymentOrder(recreateOptions(f, fetchImpl))).rejects.toMatchObject({ code });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      f.assertUnchanged(before);
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe("pending");
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(1);
    } finally { f.dispose(); }
  });

  it.each([[3, "expired"], [4, "canceled"]])("records confirmed cancel status %s without granting benefits", async (remoteStatus, localStatus) => {
    const f = await createdFixture(), remote = fullOrder(f.local);
    remote.status = remoteStatus;
    const fetchImpl = cancelStub(f.local, { code: 0, data: remote });
    try {
      expect((await cancelPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe(localStatus);
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe(localStatus);
      expect(f.users.get(user.id).credits).toBe(user.credits);
      expect(f.userStore.update).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { f.dispose(); }
  });

  it.each([[3, "expired"], [4, "canceled"]])("creates one replacement only after cancel status %s is confirmed", async (remoteStatus, localStatus) => {
    const f = await createdFixture(), remote = fullOrder(f.local);
    remote.status = remoteStatus;
    const fetchImpl = replacementStub(f.local, { code: 0, data: remote });
    try {
      const replacement = await recreateSubscriptionPaymentOrder(recreateOptions(f, fetchImpl));
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(replacement).toMatchObject({ status: "pending", method: f.local.method });
      expect(replacement.id).not.toBe(f.order.id);
      expect(replacement.number).not.toBe(f.local.number);
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe(localStatus);
      expect(findPaymentOrder(f.dataDir, replacement.id)).toMatchObject({
        payOrderUid: "fixture-remote-replacement", payAppId: appId, refreshSourceOrderId: f.order.id,
      });
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(2);
      expect(f.users.get(user.id).credits).toBe(user.credits);
      expect(f.userStore.update).not.toHaveBeenCalled();
      const afterReplacement = f.state();
      expect((await recreateSubscriptionPaymentOrder(recreateOptions(f, fetchImpl))).id).toBe(replacement.id);
      expect(f.state()).toEqual(afterReplacement);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally { f.dispose(); }
  });

  it.each([["empty object", {}], ["empty wrapped object", { data: {} }]])("retains direct-cancel compatibility for %s acknowledgement", async (_name, payload) => {
    const f = await createdFixture(), fetchImpl = cancelStub(f.local, payload);
    try {
      expect((await cancelPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("canceled");
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe("canceled");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it.each([["empty object", {}], ["empty wrapped object", { data: {} }]])("retains recreation compatibility for %s acknowledgement", async (_name, payload) => {
    const f = await createdFixture(), fetchImpl = replacementStub(f.local, payload);
    try {
      const replacement = await recreateSubscriptionPaymentOrder(recreateOptions(f, fetchImpl));
      expect(replacement.id).not.toBe(f.order.id);
      expect(replacement.status).toBe("pending");
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe("canceled");
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(2);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(f.users.get(user.id).credits).toBe(user.credits);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("accepts optional original-price metadata being absent from a complete cancellation", async () => {
    const f = await createdFixture(), remote = fullOrder(f.local);
    remote.status = 4;
    delete remote.pre_order.price;
    const fetchImpl = cancelStub(f.local, { code: 0, data: remote });
    try {
      expect((await cancelPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("canceled");
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });

  it("checks legacy cancellation identity without requiring a saved app binding", async () => {
    const f = await createdFixture(), orderPath = path.join(f.dataDir, "payment-orders.json");
    const orders = JSON.parse(fs.readFileSync(orderPath, "utf8"));
    delete orders[0].payAppId;
    fs.writeFileSync(orderPath, JSON.stringify(orders), "utf8");
    const remote = fullOrder(f.local);
    remote.status = 4;
    delete remote.app_id;
    const fetchImpl = cancelStub(f.local, { code: 0, data: remote });
    try {
      expect((await cancelPaymentOrder(refreshOptions(f, fetchImpl))).status).toBe("canceled");
      expect(f.users.get(user.id).credits).toBe(user.credits);
      expect(f.userStore.update).not.toHaveBeenCalled();
    } finally { f.dispose(); }
  });
});

describe("stale refresh responses preserve an order paid by another refresh", () => {
  it.each([3, 4, 1])("keeps payment and benefits intact after a delayed status %s response", async remoteStatus => {
    const f = await createdFixture({ create: remoteStatus === 1 ? { now: Date.now() - 700_000 } : {} });
    let releaseStatus;
    const statusGate = new Promise(resolve => { releaseStatus = resolve; });
    const oldFetch = vi.fn(async (url, options) => {
      expect(options.method || "GET").toBe("GET");
      expect(new URL(url).pathname).toBe(`/api/v1/order/${encodeURIComponent(f.local.payOrderUid)}/status`);
      return statusGate;
    });
    const paidFetch = refreshStub(f.local, () => response({ code: 0, data: fullOrder(f.local) }));
    let staleRefresh;
    try {
      if (remoteStatus === 1) expect(new Date(f.local.expiresAt).getTime()).toBeLessThan(Date.now());
      staleRefresh = refreshPaymentOrder(refreshOptions(f, oldFetch));
      expect(oldFetch).toHaveBeenCalledTimes(1);
      expect(f.userStore.update).not.toHaveBeenCalled();

      const paid = await refreshPaymentOrder(refreshOptions(f, paidFetch));
      expect(paid.status).toBe("paid");
      expect(paidFetch).toHaveBeenCalledTimes(2);
      expect(f.users.get(user.id)).toMatchObject({ credits: 273, paymentGrantIds: [f.order.id] });
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
      const afterPaid = f.state();

      releaseStatus(response({ code: 0, data: remoteStatus }));
      expect(await staleRefresh).toEqual(paid);
      expect(f.state()).toEqual(afterPaid);
      expect(findPaymentOrder(f.dataDir, f.order.id).status).toBe("paid");
      expect(oldFetch).toHaveBeenCalledTimes(1);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);

      const unexpectedFetch = vi.fn(async () => { throw new Error("Paid orders must not make another provider request"); });
      await expect(recreateSubscriptionPaymentOrder(recreateOptions(f, unexpectedFetch))).rejects.toMatchObject({
        status: 409, code: "PAYMENT_ALREADY_PAID",
      });
      expect(unexpectedFetch).not.toHaveBeenCalled();
      expect(listUserPaymentOrders(f.dataDir, user.id)).toHaveLength(1);
      expect(await refreshPaymentOrder(refreshOptions(f, unexpectedFetch))).toEqual(paid);
      expect(unexpectedFetch).not.toHaveBeenCalled();
      expect(f.state()).toEqual(afterPaid);
      expect(f.userStore.update).toHaveBeenCalledTimes(1);
    } finally {
      releaseStatus(response({ code: 0, data: remoteStatus }));
      if (staleRefresh) await staleRefresh.catch(() => {});
      f.dispose();
    }
  });
});
