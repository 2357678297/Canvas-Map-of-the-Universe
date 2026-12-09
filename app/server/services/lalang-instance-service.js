// 浪浪智能体实例服务
//
// - 每次构建保留一个实例（可 duplicate 出新草稿），可删除、可切换（同一时刻仅一个 active）。
// - 存储：DATA_DIR/collection-lalang-instances.json + collection-lalang-runtime.json，
//   两个全新文件，不读写任何既有生产数据文件。
// - 空库自动播种"基线"实例，保证线上首次部署后行为与历史版本完全一致。

import { createCollection } from "../crypto/store.js";
import {
  LALANG_INSTANCE_STATUS,
  defaultLalangInstance,
  normalizeLalangInstanceMeta,
  normalizeLalangRuntimeState,
  publicLalangInstance,
} from "../../shared/lalang-instance-schema.js";

const RUNTIME_ID = "runtime";

export function createLalangInstanceService({
  instances = createCollection("lalang-instances"),
  runtime = createCollection("lalang-runtime"),
  now = () => new Date(),
} = {}) {
  function ensureSeeded() {
    if (!instances.find(() => true).length) {
      const seed = defaultLalangInstance(now().toISOString());
      instances.insert({ ...seed });
    }
  }

  function sorted() {
    ensureSeeded();
    return instances.find(() => true).sort((a, b) =>
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id))
    );
  }

  function assertNotDuplicateName(name, exceptId = "") {
    const hit = instances.find(item => item.id !== exceptId && item.name === name);
    if (hit.length) throw new Error("已存在同名实例");
  }

  return {
    // 全部实例（管理端）
    listAdmin() {
      return sorted().map(publicLalangInstance);
    },

    // 当前对用户生效的实例：active 优先，其次最早的未归档实例，最后兜底播种默认实例。
    resolveActive() {
      ensureSeeded();
      const all = instances.find(() => true);
      const active = all.find(item => item.status === LALANG_INSTANCE_STATUS.ACTIVE)
        || all.filter(item => item.status !== LALANG_INSTANCE_STATUS.ARCHIVED)
          .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))[0];
      return publicLalangInstance(active || all[0]);
    },

    get(id) {
      const current = instances.findById(String(id || ""));
      if (!current) throw new Error("实例不存在");
      return publicLalangInstance(current);
    },

    create(input) {
      ensureSeeded();
      // 新建默认即为 active（构建一个实例的目的就是让它上线）；显式传入其他状态除外。
      const normalized = normalizeLalangInstanceMeta({
        ...input,
        status: input?.status ?? LALANG_INSTANCE_STATUS.ACTIVE,
      });
      assertNotDuplicateName(normalized.name);
      const timestamp = now().toISOString();
      const created = instances.insert({
        ...normalized,
        id: "inst-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (created.status === LALANG_INSTANCE_STATUS.ACTIVE) this.activate(created.id);
      return publicLalangInstance(instances.findById(created.id));
    },

    update(id, input) {
      ensureSeeded();
      const current = instances.findById(String(id || ""));
      if (!current) throw new Error("实例不存在");
      const normalized = normalizeLalangInstanceMeta(input, current);
      assertNotDuplicateName(normalized.name, current.id);
      if (current.status === LALANG_INSTANCE_STATUS.ACTIVE && normalized.status !== LALANG_INSTANCE_STATUS.ACTIVE) {
        // 唯一 active 不允许通过 update 降级，必须走 activate 切换，避免出现无 active 的线上状态。
        const others = instances.find(item => item.id !== current.id && item.status === LALANG_INSTANCE_STATUS.ACTIVE);
        if (!others.length && normalized.status !== LALANG_INSTANCE_STATUS.ARCHIVED) {
          throw new Error("至少保留一个启用中的实例；请先切换其他实例再修改当前状态");
        }
      }
      const updated = instances.update(current.id, { ...normalized, updatedAt: now().toISOString() });
      if (updated.status === LALANG_INSTANCE_STATUS.ACTIVE) {
        for (const other of instances.find(item => item.id !== updated.id && item.status === LALANG_INSTANCE_STATUS.ACTIVE)) {
          instances.update(other.id, { status: LALANG_INSTANCE_STATUS.ARCHIVED, updatedAt: now().toISOString() });
        }
      }
      return publicLalangInstance(updated);
    },

    remove(id) {
      ensureSeeded();
      const current = instances.findById(String(id || ""));
      if (!current) throw new Error("实例不存在");
      const remaining = instances.find(item => item.id !== current.id);
      if (!remaining.length) throw new Error("至少保留一个实例，不能删除最后一个");
      instances.delete(current.id);
      if (current.status === LALANG_INSTANCE_STATUS.ACTIVE) {
        // 删除 active 时自动把最新的非归档实例顶上，保证线上始终有生效实例。
        const next = remaining
          .filter(item => item.status !== LALANG_INSTANCE_STATUS.ARCHIVED)
          .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0] || remaining[0];
        instances.update(next.id, { status: LALANG_INSTANCE_STATUS.ACTIVE, updatedAt: now().toISOString() });
      }
      return { id: String(id), activatedId: this.resolveActive()?.id || "" };
    },

    activate(id) {
      ensureSeeded();
      const current = instances.findById(String(id || ""));
      if (!current) throw new Error("实例不存在");
      if (current.status === LALANG_INSTANCE_STATUS.ARCHIVED) {
        instances.update(current.id, { status: LALANG_INSTANCE_STATUS.DRAFT, updatedAt: now().toISOString() });
      }
      for (const other of instances.find(item => item.id !== current.id && item.status === LALANG_INSTANCE_STATUS.ACTIVE)) {
        instances.update(other.id, { status: LALANG_INSTANCE_STATUS.ARCHIVED, updatedAt: now().toISOString() });
      }
      const updated = instances.update(String(id), { status: LALANG_INSTANCE_STATUS.ACTIVE, updatedAt: now().toISOString() });
      return publicLalangInstance(updated);
    },

    // 复制为新草稿："每次构建都保留实例"的主入口——在旧实例基础上改出新构建，历史不受影响。
    duplicate(id, input = {}) {
      ensureSeeded();
      const current = instances.findById(String(id || ""));
      if (!current) throw new Error("实例不存在");
      const normalized = normalizeLalangInstanceMeta({
        name: input.name || `${current.name}-副本`,
        description: input.description ?? current.description,
        buildNote: input.buildNote || `复制自 ${current.name}`,
        status: LALANG_INSTANCE_STATUS.DRAFT,
        config: current.config,
      });
      assertNotDuplicateName(normalized.name);
      const timestamp = now().toISOString();
      const created = instances.insert({
        ...normalized,
        id: "inst-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return publicLalangInstance(created);
    },

    // ── 调试模式 ─────────────────────────────────────────────
    getRuntimeState() {
      const record = runtime.findById(RUNTIME_ID);
      return normalizeLalangRuntimeState(record || {});
    },

    setDebugMode(enabled) {
      const next = normalizeLalangRuntimeState({ ...this.getRuntimeState(), debugMode: enabled === true });
      if (runtime.findById(RUNTIME_ID)) runtime.update(RUNTIME_ID, next);
      else runtime.insert({ id: RUNTIME_ID, ...next });
      return next;
    },
  };
}
