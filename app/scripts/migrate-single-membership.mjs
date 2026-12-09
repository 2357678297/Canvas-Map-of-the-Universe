import fs from "node:fs";
import path from "node:path";

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

const currentFile = path.resolve(argValue("--current") || "");
const sourceFile = path.resolve(argValue("--source") || "");
const apply = process.argv.includes("--apply");

if (!currentFile || !sourceFile) {
  throw new Error("Usage: node migrate-single-membership.mjs --current <users.json> --source <backup.json> [--apply]");
}

const currentUsers = JSON.parse(fs.readFileSync(currentFile, "utf8"));
const sourceUsers = JSON.parse(fs.readFileSync(sourceFile, "utf8"));
if (!Array.isArray(currentUsers) || !Array.isArray(sourceUsers)) throw new Error("User collections must be JSON arrays");

const legacyTiers = new Set(["member", "silver", "gold", "diamond"]);
const sourceById = new Map(sourceUsers.filter(user => user?.id).map(user => [user.id, user]));
const now = Date.now();

function rawSourceTier(user) {
  const membership = user?.membership && typeof user.membership === "object" ? user.membership : null;
  const roles = Array.isArray(user?.roles) ? user.roles.map(role => String(role).toLowerCase()) : [];
  return String(membership?.tier || roles.find(role => legacyTiers.has(role)) || "").toLowerCase();
}

function sourceMembership(user) {
  const membership = user?.membership && typeof user.membership === "object" ? user.membership : null;
  const tier = rawSourceTier(user);
  if (!legacyTiers.has(tier)) return null;
  const status = String(membership?.status || "active").toLowerCase();
  if (["disabled", "inactive", "expired", "cancelled"].includes(status)) return null;
  const expiresAt = membership?.expiresAt || null;
  const expiresAtMs = expiresAt ? new Date(expiresAt).getTime() : null;
  if (Number.isFinite(expiresAtMs) && expiresAtMs <= now) return null;
  return { tier: "member", status: "active", expiresAt };
}

let restoredMembers = 0;
let removedLegacyRoles = 0;
let missingFromCurrent = 0;
const updatedAt = new Date().toISOString();
const migrated = currentUsers.map(user => {
  if (!user?.id) return user;
  const originalRoles = Array.isArray(user.roles) ? user.roles : ["user"];
  const cleanRoles = originalRoles.filter(role => !legacyTiers.has(String(role).toLowerCase()));
  if (cleanRoles.length !== originalRoles.length) removedLegacyRoles += originalRoles.length - cleanRoles.length;
  const source = sourceById.get(user.id);
  const membership = sourceMembership(source);
  if (!membership) return { ...user, roles: cleanRoles, membership: null };
  cleanRoles.push("member");
  restoredMembers += 1;
  return {
    ...user,
    roles: [...new Set(cleanRoles)],
    membership: { ...membership, updatedAt },
  };
});

for (const source of sourceUsers) {
  if (sourceMembership(source) && !currentUsers.some(user => user?.id === source.id)) missingFromCurrent += 1;
}

if (apply) {
  const tempFile = `${currentFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(migrated, null, 2), "utf8");
  fs.renameSync(tempFile, currentFile);
}

const counts = {
  mode: apply ? "apply" : "dry-run",
  currentUsers: currentUsers.length,
  sourceUsers: sourceUsers.length,
  restoredMembers,
  missingFromCurrent,
  removedLegacyRoles,
  finalMemberUsers: migrated.filter(user => Array.isArray(user?.roles) && user.roles.includes("member")).length,
  finalLegacyTierRoles: migrated.reduce((total, user) => total + (Array.isArray(user?.roles) ? user.roles.filter(role => ["silver", "gold", "diamond"].includes(String(role).toLowerCase())).length : 0), 0),
  sourceTierCounts: Object.fromEntries([...new Set(sourceUsers.map(rawSourceTier).filter(Boolean))].sort().map(tier => [tier, sourceUsers.filter(user => rawSourceTier(user) === tier).length])),
  sourceDisabledCandidates: sourceUsers.filter(user => legacyTiers.has(rawSourceTier(user)) && ["disabled", "inactive", "expired", "cancelled"].includes(String(user?.membership?.status || "active").toLowerCase())).length,
  sourceExpiredCandidates: sourceUsers.filter(user => {
    if (!legacyTiers.has(rawSourceTier(user)) || !user?.membership?.expiresAt) return false;
    const expiresAt = new Date(user.membership.expiresAt).getTime();
    return Number.isFinite(expiresAt) && expiresAt <= now;
  }).length,
};

process.stdout.write(JSON.stringify(counts));
