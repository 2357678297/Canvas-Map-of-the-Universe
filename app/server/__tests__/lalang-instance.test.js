import { describe, it, expect, beforeEach } from "vitest";
import { clearAll } from "../crypto/store.js";
import { createLalangInstanceService } from "../services/lalang-instance-service.js";
import {
  LALANG_INSTANCE_STATUS,
  normalizeLalangInstanceConfig,
  publicLalangInstance,
} from "../../shared/lalang-instance-schema.js";

function freshService() {
  return createLalangInstanceService();
}

describe("浪浪实例构建", () => {
  beforeEach(() => {
    clearAll();
  });

  it("空库自动播种基线实例且对用户生效", () => {
    const service = freshService();
    const active = service.resolveActive();
    expect(active).toBeTruthy();
    expect(active.id).toBe("baseline");
    expect(active.status).toBe(LALANG_INSTANCE_STATUS.ACTIVE);
    // 基线实例配置必须等价于"没有实例系统"：无追加提示词、无技能白名单。
    expect(active.config.systemPromptAppend).toBe("");
    expect(active.config.enabledSkillIds).toEqual([]);
    expect(service.listAdmin().length).toBe(1);
  });

  it("创建实例即激活，旧 active 自动归档", () => {
    const service = freshService();
    const created = service.create({ name: "构建 A", config: { welcomeMessage: "你好" } });
    expect(created.status).toBe(LALANG_INSTANCE_STATUS.ACTIVE);
    expect(service.resolveActive().id).toBe(created.id);
    expect(service.get("baseline").status).not.toBe(LALANG_INSTANCE_STATUS.ACTIVE);
  });

  it("duplicate 复制为草稿并保留原配置，历史实例不受影响（每次构建保留）", () => {
    const service = freshService();
    const v1 = service.create({ name: "v1", config: { quickPrompts: ["做主图"] } });
    const v2 = service.duplicate(v1.id, { name: "v2 构建" });
    expect(v2.status).toBe(LALANG_INSTANCE_STATUS.DRAFT);
    expect(v2.config.quickPrompts).toEqual(["做主图"]);
    expect(v2.id).not.toBe(v1.id);
    expect(service.get(v1.id).config.quickPrompts).toEqual(["做主图"]);
  });

  it("activate 切换唯一 active；draft 激活后脱离归档态", () => {
    const service = freshService();
    const a = service.create({ name: "A" });
    const b = service.duplicate(a.id, { name: "B" });
    const activated = service.activate(b.id);
    expect(activated.status).toBe(LALANG_INSTANCE_STATUS.ACTIVE);
    expect(service.resolveActive().id).toBe(b.id);
    expect(service.get(a.id).status).toBe(LALANG_INSTANCE_STATUS.ARCHIVED);
  });

  it("删除 active 实例时自动顶起下一个可用实例", () => {
    const service = freshService();
    const a = service.create({ name: "A" });
    const b = service.duplicate(a.id, { name: "B" });
    service.activate(a.id);
    const result = service.remove(a.id);
    expect(result.id).toBe(a.id);
    expect(service.resolveActive().id).toBe(b.id);
  });

  it("不能删除最后一个实例", () => {
    const service = freshService();
    expect(() => service.remove("baseline")).toThrow(/至少保留一个实例/);
  });

  it("update 不能把唯一 active 改成非 active", () => {
    const service = freshService();
    const a = service.create({ name: "A" });
    expect(() => service.update(a.id, { name: "A", status: LALANG_INSTANCE_STATUS.DRAFT })).toThrow(/至少保留一个启用中/);
  });

  it("重名实例被拒绝", () => {
    const service = freshService();
    service.create({ name: "构建 X" });
    expect(() => service.create({ name: "构建 X" })).toThrow(/同名/);
    const a = service.listAdmin().find(item => item.name === "构建 X");
    expect(() => service.duplicate(a.id, { name: "构建 X" })).toThrow(/同名/);
    // 不指定名称时自动生成"-副本"后缀，不冲突
    const copy = service.duplicate(a.id);
    expect(copy.name).toBe("构建 X-副本");
  });

  it("配置清洗：超长文本截断、非法字段剔除、布尔规范化", () => {
    const config = normalizeLalangInstanceConfig({
      systemPromptAppend: "x".repeat(5000),
      enabledSkillIds: ["Skill-A", "", "skill-a", 42],
      quickPrompts: ["合法", "y".repeat(200)],
      composerChips: Array.from({ length: 20 }, (_, i) => `chip${i}`),
      htmlCapabilityEnabled: "yes",
      voiceEnabled: false,
    });
    expect(config.systemPromptAppend.length).toBeLessThanOrEqual(4000);
    expect(config.enabledSkillIds).toEqual(["skill-a"]);
    expect(config.quickPrompts[1].length).toBeLessThanOrEqual(80);
    expect(config.composerChips.length).toBeLessThanOrEqual(8);
    expect(config.htmlCapabilityEnabled).toBe(false);
    expect(config.voiceEnabled).toBe(false);
  });

  it("publicLalangInstance 输出稳定字段集", () => {
    const view = publicLalangInstance({
      id: "inst-1",
      name: "N",
      status: "weird",
      config: { unknownField: 1, welcomeMessage: "hi" },
      secretField: "should-not-leak",
    });
    expect(Object.keys(view).sort()).toEqual(["buildNote", "config", "createdAt", "description", "id", "name", "status", "updatedAt"].sort());
    expect(view.status).toBe(LALANG_INSTANCE_STATUS.DRAFT);
    expect(JSON.stringify(view)).not.toContain("should-not-leak");
    expect(view.config.welcomeMessage).toBe("hi");
  });

  it("调试模式开关持久化", () => {
    const service = freshService();
    expect(service.getRuntimeState().debugMode).toBe(false);
    service.setDebugMode(true);
    expect(freshService().getRuntimeState().debugMode).toBe(true);
    service.setDebugMode(false);
    expect(freshService().getRuntimeState().debugMode).toBe(false);
  });
});
