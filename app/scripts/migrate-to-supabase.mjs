/**
 * 数据迁移脚本：将本地 JSON 数据导入 Supabase
 * 运行方式：cd server && node ../scripts/migrate-to-supabase.mjs
 */
import { supabase } from "../server/utils/supabase.js";
import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "..", "server", "data");

function loadJSON(file) {
  const path = join(DATA_DIR, file);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// 类型映射（本地 → Supabase CHECK 约束）
const TYPE_MAP = {
  register_bonus: "register_bonus",
  consume: "consume",
  purchase: "purchase",
  refund: "refund",
  admin_adjust: "admin_adjust",
};

async function migrateCreditTransactions() {
  const txns = loadJSON("credit-transactions.json");
  if (!txns || !txns.length) {
    console.log("[迁移] credit-transactions.json 无数据，跳过");
    return 0;
  }

  // 先查 Supabase 已有多少条
  const { count } = await supabase
    .from("credit_transactions")
    .select("*", { count: "exact", head: true });
  const existing = count ?? 0;

  console.log(`[迁移] credit-transactions: 本地 ${txns.length} 条，Supabase ${existing} 条`);

  let inserted = 0;
  for (const tx of txns) {
    const mappedType = TYPE_MAP[tx.type] || "admin_adjust";

    const record = {
      id: tx.id,
      user_id: tx.userId,
      amount: tx.amount,
      type: mappedType,
      description: tx.description || "",
      related_id: tx.meta?.taskId || tx.meta?.keyId || null,
      created_at: tx.createdAt,
    };

    const { error } = await supabase.from("credit_transactions").upsert(record, {
      onConflict: "id",
      ignoreDuplicates: false,
    });

    if (error) {
      console.error(`  [失败] ${tx.id}: ${error.message}`);
    } else {
      inserted++;
    }
  }

  console.log(`[迁移] credit-transactions: 成功导入 ${inserted}/${txns.length} 条`);
  return inserted;
}

async function main() {
  console.log("=== 开始数据迁移：本地 JSON → Supabase ===\n");

  // 1. 积分交易
  await migrateCreditTransactions();

  // 2. pricing_config 已有初始数据（之前 SQL 插入过），跳过

  console.log("\n=== 迁移完成 ===");
  console.log("如需导入 generation_tasks 或其他表，请补充脚本");
}

main().catch(console.error);
