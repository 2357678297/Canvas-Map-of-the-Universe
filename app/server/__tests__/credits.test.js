import { describe, it, expect, beforeEach } from "vitest";
import { recordTransaction, getUserTransactions, getAllTransactions } from "../credits/transactions.js";

describe("积分交易记录", () => {
  it("记录并查询用户交易", () => {
    const { transactions: before } = getUserTransactions("test-user-1");
    recordTransaction("test-user-1", 100, "register_bonus", "注册赠送");
    recordTransaction("test-user-1", -10, "consume", "生成图片消耗", { modelId: "gpt-image-2" });
    recordTransaction("test-user-2", 200, "purchase", "购买积分包");

    const { transactions, total } = getUserTransactions("test-user-1");
    expect(total).toBe(before.length + 2);
    expect(transactions[0].amount).toBe(-10);
    expect(transactions[0].type).toBe("consume");
  });
});