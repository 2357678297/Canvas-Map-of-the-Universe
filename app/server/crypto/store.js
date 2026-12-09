/**
 * 加密数据存储层
 * 所有敏感字段自动加解密，自动持久化到文件
 */
import crypto from "node:crypto";
import { encryptJSON, decryptJSON } from "../crypto/index.js";
import { env } from "../config/env.js";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
mkdirSync(DATA_DIR, { recursive: true });

const stores = new Map();
const persistenceListeners = new Set();

function getFilePath(name) {
  return join(DATA_DIR, "collection-" + name + ".json");
}

function loadCollection(name) {
  const fp = getFilePath(name);
  const map = new Map();
  if (existsSync(fp)) {
    try {
      const raw = JSON.parse(readFileSync(fp, "utf8"));
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (item && item.id) map.set(item.id, item);
        }
      }
    } catch (e) {
      console.warn("[STORE] Failed to load " + name + ":", e.message);
    }
  }
  return map;
}

function saveCollection(name) {
  const map = stores.get(name);
  if (!map) return;
  const arr = [];
  for (const item of map.values()) {
    arr.push(item);
  }
  try {
    const target = getFilePath(name);
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(arr, null, 2), "utf8");
    renameSync(temp, target);
    for (const listener of persistenceListeners) {
      try { listener({ name, file: target }); } catch {}
    }
  } catch (e) {
    console.warn("[STORE] Failed to save " + name + ":", e.message);
  }
}

export function createCollection(name) {
  if (!stores.has(name)) {
    stores.set(name, loadCollection(name));
  }
  return {
    name,
    insert(doc, { encryptFields = [] } = {}) {
      const id = doc.id || crypto.randomUUID();
      const record = { ...doc, id };
      for (const field of encryptFields) {
        if (record[field] !== undefined) {
          record["_" + field + "_encrypted"] = encryptJSON(record[field], env.MASTER_ENCRYPTION_KEY);
          delete record[field];
        }
      }
      stores.get(name).set(id, record);
      saveCollection(name);
      return record;
    },
    findById(id, { decryptFields = [] } = {}) {
      const record = stores.get(name).get(id);
      if (!record) return null;
      const result = { ...record };
      for (const field of decryptFields) {
        const encKey = "_" + field + "_encrypted";
        if (result[encKey] !== undefined) {
          result[field] = decryptJSON(result[encKey], env.MASTER_ENCRYPTION_KEY);
          delete result[encKey];
        }
      }
      return result;
    },
    find(predicate, { decryptFields = [] } = {}) {
      const results = [];
      for (const record of stores.get(name).values()) {
        if (predicate(record)) {
          const result = { ...record };
          for (const field of decryptFields) {
            const encKey = "_" + field + "_encrypted";
            if (result[encKey] !== undefined) {
              result[field] = decryptJSON(result[encKey], env.MASTER_ENCRYPTION_KEY);
              delete result[encKey];
            }
          }
          results.push(result);
        }
      }
      return results;
    },
    update(id, updates, { encryptFields = [] } = {}) {
      const existing = stores.get(name).get(id);
      if (!existing) return null;
      const updated = { ...existing, ...updates, id };
      for (const field of encryptFields) {
        if (updated[field] !== undefined) {
          updated["_" + field + "_encrypted"] = encryptJSON(updated[field], env.MASTER_ENCRYPTION_KEY);
          delete updated[field];
        }
      }
      stores.get(name).set(id, updated);
      saveCollection(name);
      return updated;
    },
    delete(id) {
      const ret = stores.get(name).delete(id);
      if (ret) saveCollection(name);
      return ret;
    },
    clear() {
      stores.get(name).clear();
      saveCollection(name);
    },
  };
}

export function clearAll() {
  for (const name of stores.keys()) {
    stores.get(name).clear();
    saveCollection(name);
  }
  stores.clear();
}

// Recovery restores encrypted collection files atomically. Existing route
// modules hold collection objects, so refresh their in-memory maps in place.
export function reloadAllCollections() {
  for (const name of stores.keys()) stores.set(name, loadCollection(name));
}

export function addCollectionPersistenceListener(listener) {
  if (typeof listener !== "function") return () => {};
  persistenceListeners.add(listener);
  return () => persistenceListeners.delete(listener);
}
