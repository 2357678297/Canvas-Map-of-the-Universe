import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CUSTOM_API_DEFAULT_CONFIG, CUSTOM_API_PROTOCOLS, CUSTOM_API_AGENT_ENDPOINTS, CUSTOM_API_IMAGE_ENDPOINTS, CUSTOM_API_VIDEO_ENDPOINTS } from '../../shared/user-custom-api.js';

export const CUSTOM_API_DEFAULT_SETTINGS = { schemaVersion: 1, enabled: false, weeklyEnabled: true, weeklyPriceFen: 880, weeklyDays: 7, includedPlanIds: ['member_pro', 'member_ultra'], defaults: CUSTOM_API_DEFAULT_CONFIG };
export function getCustomApiSettings(dataDir) {
  const stored = read(path.join(dataDir, 'user-custom-api-settings.json'), {});
  return { ...clone(CUSTOM_API_DEFAULT_SETTINGS), ...stored, includedPlanIds: Array.isArray(stored.includedPlanIds) ? stored.includedPlanIds.filter(id => ['member_pro', 'member_ultra'].includes(id)) : ['member_pro', 'member_ultra'], defaults: normalizeCustomApiConfig(stored.defaults || {}) };
}
const clone = value => structuredClone(value);
export function customApiError(message, code = 'CUSTOM_API_ERROR', status = 400) { return Object.assign(new Error(message), { code, status }); }
function read(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return clone(fallback); throw customApiError('自定义 API 数据读取失败', 'CUSTOM_API_STORE_ERROR', 503); } }
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
}
function text(value, max = 180) { return String(value ?? '').trim().slice(0, max); }
function enumValue(value, options, fallback) { if (value === undefined) return fallback; if (!options.includes(value)) throw customApiError('不支持的接口协议', 'CUSTOM_API_PROTOCOL_INVALID'); return value; }
function requestPath(value, fallback, optional = false) {
  const result = text(value === undefined ? fallback : value, 400);
  if (!result && optional) return '';
  if (!result.startsWith('/') || result.startsWith('//') || /[\s\\#?]/.test(result) || result.includes('..')) throw customApiError('请求路径须以 / 开头，不能包含完整地址', 'CUSTOM_API_PATH_INVALID');
  return result;
}
export function normalizeCustomApiConfig(input = {}, base = CUSTOM_API_DEFAULT_CONFIG) {
  const baseUrl = text(input.baseUrl ?? base.baseUrl, 600);
  let url;
  try { url = new URL(baseUrl); } catch { throw customApiError('请填写完整的 HTTPS 服务地址', 'CUSTOM_API_URL_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw customApiError('服务地址须为 HTTPS，且不能包含密钥或查询参数', 'CUSTOM_API_URL_INVALID');
  const protocol = enumValue(input.protocol, CUSTOM_API_PROTOCOLS, base.protocol);
  const agent = input.bindings?.agent || input.agent || {};
  const image = input.bindings?.image || input.image || {};
  const video = input.bindings?.video || input.video || {};
  const agentMode = enumValue(agent.endpointMode, CUSTOM_API_AGENT_ENDPOINTS[protocol], CUSTOM_API_AGENT_ENDPOINTS[protocol].includes(base.agent.endpointMode) ? base.agent.endpointMode : CUSTOM_API_AGENT_ENDPOINTS[protocol][0]);
  const model = (value, fallback) => { const result = text(value ?? fallback, 180); if (/[\r\n]/.test(result)) throw customApiError('模型 ID 格式错误'); return result; };
  return {
    schemaVersion: 1, baseUrl: url.href.replace(/\/$/, ''), protocol,
    agent: { model: model(agent.model, base.agent.model), endpointMode: agentMode },
    image: { model: model(image.model, base.image.model), endpointMode: enumValue(image.endpointMode, CUSTOM_API_IMAGE_ENDPOINTS, base.image.endpointMode), generationPath: requestPath(image.generationPath, base.image.generationPath), editPath: requestPath(image.editPath, base.image.editPath, true) },
    video: { model: model(video.model, base.video.model), endpointMode: enumValue(video.endpointMode, CUSTOM_API_VIDEO_ENDPOINTS, base.video.endpointMode), createPath: requestPath(video.createPath, base.video.createPath), statusPath: requestPath(video.statusPath, base.video.statusPath), contentPath: requestPath(video.contentPath, base.video.contentPath, true) },
  };
}

export function customApiEntitlement(user, settings = CUSTOM_API_DEFAULT_SETTINGS, now = Date.now()) {
  const membership = user?.membership || {};
  const membershipExpiry = Date.parse(membership.expiresAt || '');
  const membershipActive = String(membership.status || 'active').toLowerCase() === 'active' && (Number.isFinite(membershipExpiry) ? membershipExpiry > now : !membership.expiresAt);
  const monthly = membershipActive && settings.includedPlanIds.includes(membership.planId);
  const weekly = (Array.isArray(user?.customApiGrants) ? user.customApiGrants : []).filter(row => !row.revokedAt && Date.parse(row.expiresAt) > now);
  const weeklyExpiry = weekly.reduce((maximum, row) => Math.max(maximum, Date.parse(row.expiresAt)), 0);
  const expires = monthly && !membership.expiresAt ? null : Math.max(monthly ? membershipExpiry : 0, weeklyExpiry);
  return { eligible: monthly || weekly.length > 0, enabled: settings.enabled, monthlyIncluded: monthly, source: monthly ? 'membership' : weekly.length ? 'weekly' : '', expiresAt: expires ? new Date(expires).toISOString() : null, weeklyExpiresAt: weeklyExpiry ? new Date(weeklyExpiry).toISOString() : null, planId: membership.planId || '', weeklyPriceFen: settings.weeklyPriceFen, weeklyDays: settings.weeklyDays, weeklyEnabled: settings.enabled && settings.weeklyEnabled, checkedAt: new Date(now).toISOString() };
}

export function buildCustomApiWeeklyGrant(user, sourceId, days, now = Date.now()) {
  const grants = Array.isArray(user.customApiGrants) ? user.customApiGrants : [];
  if (grants.some(row => row.sourceId === sourceId)) return grants;
  const start = grants.filter(row => !row.revokedAt).reduce((expiry, row) => Math.max(expiry, Date.parse(row.expiresAt) || 0), now);
  return [...grants, { sourceId, startsAt: new Date(start).toISOString(), expiresAt: new Date(start + days * 86400000).toISOString(), days, grantedAt: new Date(now).toISOString() }];
}

export function createUserCustomApiService({ dataDir, userStore, encryptionKey, now = Date.now }) {
  const settingsFile = path.join(dataDir, 'user-custom-api-settings.json');
  const usersFile = path.join(dataDir, 'secure-store', 'user-custom-api.json');
  const tasksFile = path.join(dataDir, 'user-custom-api-tasks.json');
  const key = Buffer.isBuffer(encryptionKey) ? encryptionKey : Buffer.from(String(encryptionKey || ''), 'hex');
  if (key.length !== 32) throw customApiError('自定义 API 加密服务未配置', 'CUSTOM_API_ENCRYPTION_UNAVAILABLE', 503);
  const encrypt = value => { const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); return { iv: iv.toString('hex'), data: Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('hex'), tag: cipher.getAuthTag().toString('hex') }; };
  const decrypt = value => { const cipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'hex')); cipher.setAuthTag(Buffer.from(value.tag, 'hex')); return Buffer.concat([cipher.update(Buffer.from(value.data, 'hex')), cipher.final()]).toString('utf8'); };
  const activeSnapshots = new Map();
  const pinSnapshot = execution => { const ref = execution.ownerUserId+":"+execution.credentialRef; activeSnapshots.set(ref,(activeSnapshots.get(ref)||0)+1); return () => { const count=activeSnapshots.get(ref)-1;if(count>0)activeSnapshots.set(ref,count);else activeSnapshots.delete(ref);pruneCredentials(execution.ownerUserId); }; };
  const settings = () => getCustomApiSettings(dataDir);
  const user = id => { const found = userStore.findById(id); if (!found) throw customApiError('用户不存在', 'CUSTOM_API_USER_NOT_FOUND', 404); return found; };
  const entitlement = id => customApiEntitlement(user(id), settings(), now());
  const sessionKey = id => crypto.createHash('sha256').update(text(id, 100)).digest('hex');
  const state = id => read(usersFile, { users: {} }).users[id] || { sessions: {}, credentials: {} };
  const publicConfig = id => {
    const stored = state(id); const conf = stored.config || settings().defaults;
    return { ...clone(conf), configVersion: stored.configVersion || 0, keySet: !!stored.credentialRef, keyMask: stored.credentialRef ? '已配置 · ••••••••' : '', routeMode: stored.defaultMode || 'official', ownerUserId: id };
  };
  const mode = (id, sessionId = '') => { const stored = state(id); return stored.sessions?.[sessionKey(sessionId)]?.mode || stored.defaultMode || 'official'; };
  function rememberSession(id, sessionId) {
    if (!sessionId) return;
    const all = read(usersFile, { users: {} }); const stored = all.users[id] || { sessions: {}, credentials: {} };
    const ref = sessionKey(sessionId); if (Object.hasOwn(stored.sessions || {}, ref)) return;
    stored.sessions = { ...(stored.sessions || {}), [ref]: { mode: stored.defaultMode || 'official', updatedAt: new Date(now()).toISOString() } };
    all.users[id] = stored; write(usersFile, all);
  }
  function requireAccess(id) {
    const access = entitlement(id);
    if (!access.enabled) throw customApiError('自定义 API 暂未开放，可切回官方使用', 'CUSTOM_API_DISABLED', 403);
    if (!access.eligible) throw customApiError('自定义 API 使用权已到期或尚未开通', 'CUSTOM_API_ENTITLEMENT_REQUIRED', 403);
    return access;
  }
  function setMode(id, sessionId, nextMode, configVersion) {
    if (!['official', 'custom'].includes(nextMode)) throw customApiError('路由模式错误');
    if (nextMode === 'custom') { requireAccess(id); if (!state(id).credentialRef) throw customApiError('请先填写 API Key', 'CUSTOM_API_KEY_REQUIRED'); }
    const all = read(usersFile, { users: {} }); const stored = all.users[id] || { sessions: {}, credentials: {} };
    if (configVersion !== undefined && Number(configVersion) !== Number(stored.configVersion || 0)) throw customApiError('配置已被更新，请重新打开卡片', 'CUSTOM_API_CONFIG_CONFLICT', 409);
    stored.defaultMode = nextMode;
    if (sessionId) stored.sessions = { ...(stored.sessions || {}), [sessionKey(sessionId)]: { mode: nextMode, updatedAt: new Date(now()).toISOString() } };
    all.users[id] = stored; write(usersFile, all);
    return card(id, sessionId);
  }
  function saveConfig(id, input, sessionId = '') {
    requireAccess(id);
    const all = read(usersFile, { users: {} }); const stored = all.users[id] || { sessions: {}, credentials: {} };
    if (input.configVersion !== undefined && Number(input.configVersion) !== Number(stored.configVersion || 0)) throw customApiError('配置已被更新，请重新打开卡片', 'CUSTOM_API_CONFIG_CONFLICT', 409);
    const config = normalizeCustomApiConfig(input, stored.config || settings().defaults);
    if (!config.agent.model) throw customApiError('请填写 Agent 模型', 'CUSTOM_API_MODEL_REQUIRED');
    const rawKey = String(input.apiKey || '').trim();
    if (rawKey && (rawKey.length > 4096 || /\s/.test(rawKey))) throw customApiError('API Key 格式错误', 'CUSTOM_API_KEY_INVALID');
    if (rawKey) { stored.credentialRef = crypto.randomUUID(); stored.credentials ||= {}; stored.credentials[stored.credentialRef] = encrypt(rawKey); }
    if (!stored.credentialRef) throw customApiError('请填写 API Key', 'CUSTOM_API_KEY_REQUIRED');
    stored.config = config; stored.configVersion = Number(stored.configVersion || 0) + 1;
    stored.defaultMode = 'custom';
    if (sessionId) stored.sessions = { ...(stored.sessions || {}), [sessionKey(sessionId)]: { mode: 'custom', updatedAt: new Date(now()).toISOString() } };
    all.users[id] = stored; write(usersFile, all);
    pruneCredentials(id); return card(id, sessionId);
  }
  function card(id, sessionId = '') { return { type: 'user_custom_api', ownerUserId: id, sessionId: text(sessionId, 100), entitlement: entitlement(id), config: { ...publicConfig(id), routeMode: mode(id, sessionId) } }; }
  function snapshot(id, sessionId = '') {
    requireAccess(id); const stored = state(id);
    if (!stored.config || !stored.credentialRef) throw customApiError('请先保存自定义 API 配置', 'CUSTOM_API_KEY_REQUIRED');
    return { routeMode: 'custom', ownerUserId: id, configVersion: stored.configVersion, credentialRef: stored.credentialRef, config: clone(stored.config), sessionId: text(sessionId, 100) };
  }
  function credential(snapshot) { const encrypted = state(snapshot.ownerUserId).credentials?.[snapshot.credentialRef]; if (!encrypted) throw customApiError('任务凭据已失效，请更新配置后重新提交', 'CUSTOM_API_CREDENTIAL_MISSING', 409); return decrypt(encrypted); }
  function task(id, taskId) { const found = read(tasksFile, { tasks: {} }).tasks[taskId]; if (!found || found.ownerUserId !== id) throw customApiError('任务不存在', 'CUSTOM_API_TASK_NOT_FOUND', 404); return found; }
  function saveTask(value) { const all = read(tasksFile, { tasks: {} }); all.tasks[value.id] = value; write(tasksFile, all); return value; }
  function publicTask(value) { const { snapshot: execution, parameters, ...safe } = value; safe.parameters = { ...parameters, imageUrls: undefined, referenceCount: parameters.imageUrls?.length || 0 }; return { ...safe, routeMode: 'custom', model: execution?.config?.[value.kind]?.model || safe.model, configVersion: execution?.configVersion }; }
  function createDraft(id, sessionId, kind, input, fixedSnapshot) {
    const execution = fixedSnapshot ? clone(fixedSnapshot) : snapshot(id, sessionId);
    if (execution.ownerUserId !== id) throw customApiError('路由归属错误');
    if (!['image', 'video'].includes(kind) || !execution.config[kind]?.model) throw customApiError('请先配置对应的图片或视频模型', 'CUSTOM_API_MODEL_REQUIRED');
    const prompt = text(input.prompt, 12000); if (!prompt) throw customApiError('缺少提示词');
    return saveTask({ id: 'custom_' + crypto.randomUUID(), ownerUserId: id, kind, status: 'confirmation_required', prompt, parameters: { ratio: text(input.ratio || '1:1', 20), resolution: text(input.resolution || '1K', 20), count: Math.max(1, Math.min(4, Number(input.count) || 1)), duration: Math.max(1, Math.min(30, Number(input.duration) || 8)), imageUrls: Array.isArray(input.imageUrls) ? input.imageUrls.filter(value => typeof value === 'string').slice(0, 10) : [], editSelection: input.editSelection || null }, snapshot: execution, createdAt: new Date(now()).toISOString(), updatedAt: new Date(now()).toISOString() });
  }
  function listTasks(id) { return Object.values(read(tasksFile, { tasks: {} }).tasks).filter(value => value.ownerUserId === id); }
  function pruneCredentials(id) {
    const all = read(usersFile, { users: {} }); const stored = all.users[id]; if (!stored) return;
    const live = new Set(listTasks(id).filter(t => !['completed', 'failed', 'cancelled'].includes(t.status)).map(t => t.snapshot?.credentialRef)); live.add(stored.credentialRef); for (const ref of Object.keys(stored.credentials || {})) if (activeSnapshots.has(id+":"+ref)) live.add(ref);
    for (const ref of Object.keys(stored.credentials || {})) if (!live.has(ref)) delete stored.credentials[ref];
    write(usersFile, all);
  }
  function revokeWeekly(id, sourceId) {
    const current = user(id);
    let expires = 0;
    const grants = (current.customApiGrants || []).map(row => {
      if (row.sourceId === sourceId) return { ...row, revokedAt: new Date(now()).toISOString() };
      if (row.revokedAt) return row;
      const start = Math.max(Date.parse(row.grantedAt || row.startsAt), expires);
      expires = start + Number(row.days) * 86400000;
      return { ...row, startsAt: new Date(start).toISOString(), expiresAt: new Date(expires).toISOString() };
    });
    userStore.update(id, { customApiGrants: grants }); return entitlement(id);
  }
  function saveSettings(input, adminId) {
    const old = settings();
    const next = { ...old, enabled: input.enabled === true, weeklyEnabled: input.weeklyEnabled !== false, weeklyPriceFen: Math.max(1, Math.min(1000000, Math.round(Number(input.weeklyPriceFen) || 880))), weeklyDays: Math.max(1, Math.min(366, Math.round(Number(input.weeklyDays) || 7))), includedPlanIds: Array.isArray(input.includedPlanIds) ? input.includedPlanIds.filter(value => ['member_pro', 'member_ultra'].includes(value)) : old.includedPlanIds, defaults: normalizeCustomApiConfig(input.defaults || {}, old.defaults), updatedBy: adminId, updatedAt: new Date(now()).toISOString() };
    write(settingsFile, next); return next;
  }
  return { settings, saveSettings, entitlement, publicConfig, mode, rememberSession, requireAccess, saveConfig, setMode, card, snapshot, credential, task, saveTask, publicTask, createDraft, pinSnapshot, listTasks, pruneCredentials, revokeWeekly, files: { settingsFile, usersFile, tasksFile } };
}
