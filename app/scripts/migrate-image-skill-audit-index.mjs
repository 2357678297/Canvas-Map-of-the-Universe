import fs from "node:fs";
import path from "node:path";
import { parseAgentSkillDocument } from "../server/services/admin-agent-skills.js";
import { validateGenerationIndexForSkill } from "../server/services/image-generation-audit.js";

const dataDir = path.resolve(process.argv[2] || process.env.DATA_DIR || "server/data");
const skillName = "ecom-image-compliance-guardrail";
const skillDir = path.join(dataDir, "agent-skills", "frontend", skillName);
const skillFile = path.join(skillDir, "SKILL.md");
const indexFile = path.join(skillDir, "generation-index.json");

const index = {
  version: 1,
  skill: skillName,
  baseRules: ["common.truthful-copy", "common.aigc-defects"],
  indexes: {
    "mode.text_to_image": ["mode.text-to-image"],
    "mode.image_to_image": ["mode.image-to-image"],
    "platform.amazon": ["platform.amazon"],
    "platform.temu": ["platform.temu"],
    "platform.tiktok_shop": ["platform.tiktok-shop"],
    "platform.shopee": ["platform.shopee"],
    "platform.shopify": ["platform.shopify"],
    "platform.taobao": ["platform.taobao"],
    "risk.sexual_anatomy": ["risk.sexual-anatomy"],
  },
  decisions: {
    allow: "submit",
    rewrite: "submit_sanitized",
    block: "stop_before_provider",
    need_input: "ask_user",
  },
};

function insertTagsBeforeHeading(source, heading, tags) {
  const missing = tags.filter((tag) => !source.includes(`<!-- rule:${tag} -->`));
  if (!missing.length) return source;
  const offset = source.indexOf(heading);
  if (offset < 0) throw new Error(`图片审查 Skill 缺少迁移锚点：${heading}`);
  return `${source.slice(0, offset)}${missing.map((tag) => `<!-- rule:${tag} -->\n`).join("")}${source.slice(offset)}`;
}

if (!fs.existsSync(skillFile)) {
  console.log("image-skill-audit-index: skipped (uploaded guardrail not installed)");
  process.exit(0);
}

let source = fs.readFileSync(skillFile, "utf8");
source = insertTagsBeforeHeading(source, "## Generation Mode Gate", ["mode.text-to-image", "mode.image-to-image"]);
source = insertTagsBeforeHeading(source, "## Input Checklist", ["common.truthful-copy"]);
source = insertTagsBeforeHeading(source, "## Required Reference", ["common.aigc-defects"]);
source = insertTagsBeforeHeading(source, "## Audit Workflow", [
  "platform.amazon",
  "platform.temu",
  "platform.tiktok-shop",
  "platform.shopee",
  "platform.shopify",
  "platform.taobao",
  "risk.sexual-anatomy",
]);

const parsed = parseAgentSkillDocument(source, skillName);
if (parsed.name !== skillName) throw new Error("图片审查 Skill 名称不匹配");
validateGenerationIndexForSkill({
  skillName,
  skillSource: source,
  indexSource: JSON.stringify(index),
});

fs.writeFileSync(skillFile, source, "utf8");
fs.writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`, "utf8");
console.log("image-skill-audit-index: migrated");
