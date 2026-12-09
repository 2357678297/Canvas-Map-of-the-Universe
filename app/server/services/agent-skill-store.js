import crypto from "crypto";
import fs from "fs";
import { execFile } from "child_process";
import { basename, dirname, join, resolve, sep } from "path";
import { parseAgentSkillDocument, loadAgentSkills } from "./admin-agent-skills.js";
import { createAgentSkillPublicCatalog } from "./agent-skill-public-catalog.js";
import { validateGenerationIndexForSkill } from "./image-generation-audit.js";

const DOMAIN_CONFIG = {
  frontend: { label: "前端浪浪" },
  maintenance: { label: "后台维护助手" },
};
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 120;
const MAX_ENTRY_LENGTH = 240;

function httpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeDomain(value) {
  const domain = String(value || "").trim().toLowerCase();
  if (!DOMAIN_CONFIG[domain]) throw httpError("无效的 Skill 运行域");
  return domain;
}

function assertSkillName(value) {
  const name = String(value || "").trim();
  if (!SKILL_NAME_PATTERN.test(name)) throw httpError("无效的 Skill 名称");
  return name;
}

function runFile(command, args, options = {}, execFileImpl = execFile) {
  return new Promise((resolvePromise, reject) => {
    execFileImpl(command, args, { windowsHide: true, maxBuffer: 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        const failure = httpError("Skill ZIP 无法读取或格式无效");
        failure.cause = error;
        failure.stderr = String(stderr || "").slice(0, 300);
        reject(failure);
        return;
      }
      resolvePromise({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function normalizeArchiveEntry(value) {
  const name = String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!name || name.length > MAX_ENTRY_LENGTH || /[\x00-\x1f]/.test(name)) throw httpError("Skill ZIP 包含无效路径");
  if (name.startsWith("/") || /^[a-z]:/i.test(name)) throw httpError("Skill ZIP 包含绝对路径");
  const parts = name.split("/").filter(Boolean);
  if (!parts.length || parts.some(part => part === "." || part === "..")) throw httpError("Skill ZIP 包含路径穿越");
  return name;
}

async function inspectArchive(zipFile, execFileImpl) {
  let names = [];
  let totalBytes = 0;
  if (process.platform === "win32") {
    const listed = await runFile("tar", ["-tf", zipFile], {}, execFileImpl);
    names = listed.stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  } else {
    const listed = await runFile("unzip", ["-Z1", zipFile], {}, execFileImpl);
    names = listed.stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    const attributes = await runFile("unzip", ["-Z", "-l", zipFile], {}, execFileImpl);
    if (attributes.stdout.split(/\r?\n/).some(line => /^\s*l[rwx-]{9}\s/.test(line))) {
      throw httpError("Skill ZIP 不允许符号链接");
    }
    const sizes = await runFile("unzip", ["-l", zipFile], {}, execFileImpl);
    for (const line of sizes.stdout.split(/\r?\n/)) {
      const match = line.match(/^\s*(\d+)\s+\S+\s+\S+\s+(.+)$/);
      if (match) totalBytes += Number(match[1]) || 0;
    }
  }
  if (!names.length || names.length > MAX_FILES) throw httpError("Skill ZIP 文件数量无效或超过限制");
  names = names.map(normalizeArchiveEntry);
  if (totalBytes > MAX_EXTRACTED_BYTES) throw httpError("Skill ZIP 解压体积超过 20MB");
  return { names, totalBytes };
}

async function extractArchive(zipFile, destination, execFileImpl) {
  if (process.platform === "win32") {
    await runFile("tar", ["-xf", zipFile, "-C", destination], {}, execFileImpl);
    return;
  }
  await runFile("unzip", ["-qq", zipFile, "-d", destination], {}, execFileImpl);
}

function scanExtracted(root) {
  const files = [];
  let totalBytes = 0;
  function visit(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const target = join(folder, entry.name);
      const relative = target.slice(root.length + 1).split(sep).join("/");
      normalizeArchiveEntry(relative);
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) throw httpError("Skill ZIP 不允许符号链接");
      if (stat.isDirectory()) {
        visit(target);
        continue;
      }
      if (!stat.isFile()) throw httpError("Skill ZIP 包含不支持的文件类型");
      totalBytes += stat.size;
      files.push(target);
      if (files.length > MAX_FILES || totalBytes > MAX_EXTRACTED_BYTES) {
        throw httpError("Skill ZIP 解压内容超过限制");
      }
    }
  }
  visit(root);
  return { files, totalBytes };
}

function publicSkill(skill, source) {
  return {
    name: skill.name,
    description: skill.description,
    source,
    uploaded: source === "uploaded",
  };
}

export function createAgentSkillStore({ dataDir, bundledRoot, execFileImpl = execFile } = {}) {
  if (!dataDir || !bundledRoot) throw new Error("Agent Skill store paths are required");
  const uploadedBase = resolve(dataDir, "agent-skills");
  const stagingBase = resolve(dataDir, ".agent-skill-staging");
  fs.mkdirSync(uploadedBase, { recursive: true });
  fs.mkdirSync(stagingBase, { recursive: true });
  const publicCatalog = createAgentSkillPublicCatalog({ dataDir });

  function bundledDomainRoot(domain) {
    return resolve(bundledRoot, normalizeDomain(domain));
  }

  function uploadedDomainRoot(domain) {
    const root = resolve(uploadedBase, normalizeDomain(domain));
    if (!root.startsWith(uploadedBase + sep)) throw httpError("无效的 Skill 存储路径");
    fs.mkdirSync(root, { recursive: true });
    return root;
  }

  function getSkillRoots(domain) {
    return [bundledDomainRoot(domain), uploadedDomainRoot(domain)];
  }

  function list(domain) {
    const normalized = normalizeDomain(domain);
    const merged = new Map();
    for (const skill of loadAgentSkills(bundledDomainRoot(normalized))) {
      merged.set(skill.name, publicSkill(skill, "built_in"));
    }
    for (const skill of loadAgentSkills(uploadedDomainRoot(normalized))) {
      merged.set(skill.name, publicSkill(skill, "uploaded"));
    }
    return [...merged.values()]
      .map(skill => ({ ...skill, ...publicCatalog.getAdminConfig(normalized, skill.name) }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async function upload(domain, file = {}) {
    const normalized = normalizeDomain(domain);
    const originalName = String(file.originalname || "");
    const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : null;
    if (!buffer?.length) throw httpError("未选择 Skill ZIP");
    if (!/\.zip$/i.test(originalName)) throw httpError("仅支持 ZIP 格式");
    if (buffer.length > MAX_ARCHIVE_BYTES) throw httpError("Skill ZIP 不能超过 5MB");

    const stagingId = `skill_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
    const stagingRoot = resolve(stagingBase, stagingId);
    const archiveFile = join(stagingRoot, "upload.zip");
    const extractedRoot = join(stagingRoot, "extracted");
    const preparedRoot = join(stagingRoot, "prepared");
    fs.mkdirSync(extractedRoot, { recursive: true });
    fs.mkdirSync(preparedRoot, { recursive: true });
    fs.writeFileSync(archiveFile, buffer, { mode: 0o600 });

    try {
      await inspectArchive(archiveFile, execFileImpl);
      await extractArchive(archiveFile, extractedRoot, execFileImpl);
      const scanned = scanExtracted(extractedRoot);
      const skillFiles = scanned.files.filter(filePath => basename(filePath) === "SKILL.md");
      if (skillFiles.length !== 1) throw httpError("Skill ZIP 必须且只能包含一个 SKILL.md");
      const skillFile = skillFiles[0];
      const parsed = parseAgentSkillDocument(fs.readFileSync(skillFile, "utf8"), basename(dirname(skillFile)));
      const name = assertSkillName(parsed.name);
      const generationIndexFile = join(dirname(skillFile), "generation-index.json");
      if (fs.existsSync(generationIndexFile)) {
        validateGenerationIndexForSkill({
          skillName: name,
          skillSource: fs.readFileSync(skillFile, "utf8"),
          indexSource: fs.readFileSync(generationIndexFile, "utf8"),
        });
      }
      const prepared = join(preparedRoot, name);
      fs.cpSync(dirname(skillFile), prepared, { recursive: true, errorOnExist: true });

      const destinationRoot = uploadedDomainRoot(normalized);
      const destination = resolve(destinationRoot, name);
      if (!destination.startsWith(destinationRoot + sep)) throw httpError("无效的 Skill 安装路径");
      const backup = resolve(stagingRoot, `previous-${name}`);
      let hadPrevious = false;
      if (fs.existsSync(destination)) {
        fs.renameSync(destination, backup);
        hadPrevious = true;
      }
      try {
        fs.renameSync(prepared, destination);
      } catch (error) {
        if (hadPrevious && fs.existsSync(backup)) fs.renameSync(backup, destination);
        throw error;
      }
      if (hadPrevious && fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
      return { domain: normalized, skill: publicSkill(parsed, "uploaded"), replaced: hadPrevious };
    } finally {
      if (stagingRoot.startsWith(stagingBase + sep)) fs.rmSync(stagingRoot, { recursive: true, force: true });
    }
  }

  function remove(domain, skillName) {
    const normalized = normalizeDomain(domain);
    const name = assertSkillName(skillName);
    const domainRoot = uploadedDomainRoot(normalized);
    const target = resolve(domainRoot, name);
    if (!target.startsWith(domainRoot + sep)) throw httpError("无效的 Skill 删除路径");
    if (!fs.existsSync(target)) throw httpError("只能删除后台上传的 Skill", 404);
    fs.rmSync(target, { recursive: true, force: true });
    publicCatalog.disable(normalized, name);
    return { domain: normalized, name };
  }

  function savePublicConfig(domain, skillName, input = {}) {
    const normalized = normalizeDomain(domain);
    const name = assertSkillName(skillName);
    if (!list(normalized).some(skill => skill.name === name)) throw httpError("Skill 不存在", 404);
    return publicCatalog.save(normalized, name, input);
  }

  function resolveAutomatic(domain, context = {}) {
    const normalized = normalizeDomain(domain);
    return publicCatalog.resolveAutomatic(loadAgentSkills(getSkillRoots(normalized)), context);
  }

  return { domains: DOMAIN_CONFIG, getSkillRoots, list, upload, remove, savePublicConfig, resolveAutomatic };
}
