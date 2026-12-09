import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(process.argv[2] || "");
if (!dataDir || dataDir === path.parse(dataDir).root) throw new Error("DATA_DIR is required");

const generationModeGate = `## Generation Mode Gate

Compliance review always applies. For text-to-image requests without a reference image, keep platform, category, truthful-copy, ratio, and AIGC-defect checks; skip only source-dependent checks such as preserving an unseen image, editing coordinates, or reference-image compositing. Do not require an upload or turn the request into图生图. Apply source-preservation and editing-region checks when reference images are actually supplied. Ask for an upload only when the user explicitly requests editing an existing image.`;
const skillNames = ["ecom-image-compliance-guardrail", "walangx-image-prompt-rules", "ecommerce-ai-image-prompts"];
const root = path.join(dataDir, "agent-skills", "frontend");
const changed = [];
const skipped = [];

for (const name of skillNames) {
  const file = path.join(root, name, "SKILL.md");
  if (!fs.existsSync(file)) {
    skipped.push(`${name}:missing`);
    continue;
  }
  const source = fs.readFileSync(file, "utf8");
  if (source.includes("## Generation Mode Gate")) {
    skipped.push(`${name}:already-patched`);
    continue;
  }
  const marker = /\n## (?:Required Reference|Language Boundary|Request Gate|Non-negotiable Rules|Workflow)/;
  const match = marker.exec(source);
  if (!match) {
    skipped.push(`${name}:unsupported-layout`);
    continue;
  }
  const insertAt = match.index + 1;
  const next = `${source.slice(0, insertAt)}${generationModeGate}\n\n${source.slice(insertAt)}`;
  const backup = `${file}.before-generation-mode`;
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  fs.writeFileSync(file, next, "utf8");
  changed.push(name);
}

console.log(JSON.stringify({ ok: true, changed, skipped }));
