import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { grantCreditLot, grantTimesCardLot } from './billing-wallet-service.js';
import { recordLedgerOnce, todayKey } from './membership-service.js';

const defaults = () => ({ enabled: false, title: '每日抽奖', dailyLimit: 1, startsAt: '', endsAt: '', prizes: [
  { id: 'credits', name: '5 活动积分', type: 'credits', amount: 5, weight: 80, stock: -1, validDays: 30, modelIds: ['image2'], resolutionKeys: ['1K'] },
  { id: 'none', name: '谢谢参与', type: 'none', amount: 0, weight: 20, stock: -1, validDays: 30, modelIds: ['image2'], resolutionKeys: ['1K'] },
] });
function read(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; } }
function write(file, data) { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = file + '.' + crypto.randomUUID() + '.tmp'; fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file); }
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function integer(value, min, max, name) { if (!Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail(`${name}无效`); return Number(value); }
export function normalizeLotteryConfig(input) {
  if (!input || typeof input.enabled !== 'boolean') fail('请选择抽奖开关');
  const config = { enabled: input.enabled, title: String(input.title || '每日抽奖').trim().slice(0, 40), dailyLimit: integer(input.dailyLimit, 1, 100, '每日次数'), startsAt: '', endsAt: '', prizes: [] };
  for (const key of ['startsAt', 'endsAt']) { if (input[key]) { if (!Number.isFinite(Date.parse(input[key]))) fail('活动时间无效'); config[key] = new Date(input[key]).toISOString(); } }
  if (config.startsAt && config.endsAt && config.endsAt <= config.startsAt) fail('结束时间必须晚于开始时间');
  if (!Array.isArray(input.prizes) || !input.prizes.length || input.prizes.length > 20) fail('请配置 1 至 20 个奖项');
  const ids = new Set();
  config.prizes = input.prizes.map(item => {
    const id = String(item.id || ''); if (!/^[a-zA-Z0-9_-]{1,60}$/.test(id) || ids.has(id)) fail('奖项编号重复或无效'); ids.add(id);
    if (!['credits', 'times', 'none'].includes(item.type)) fail('奖项类型无效');
    const name = String(item.name || '').trim().slice(0, 60); if (!name) fail('请填写奖项名称');
    if ((item.modelIds && !Array.isArray(item.modelIds)) || (item.resolutionKeys && !Array.isArray(item.resolutionKeys))) fail('模型和分辨率格式无效');
    const modelIds = [...new Set((item.modelIds || []).map(String).map(x => x.trim()).filter(Boolean))];
    const resolutionKeys = [...new Set((item.resolutionKeys || []).map(String).map(x => x.trim()).filter(Boolean))];
    if (item.type === 'times' && (!modelIds.length || !resolutionKeys.length || modelIds.length > 20 || resolutionKeys.length > 10)) fail('次数卡需指定适用模型和分辨率');
    return { id, name, type: item.type, amount: item.type === 'none' ? 0 : integer(item.amount, 1, 100000, '奖励数量'), weight: integer(item.weight, 0, 1000000, '奖项权重'), stock: integer(item.stock ?? -1, -1, 1000000, '奖品库存'), validDays: integer(item.validDays ?? 30, 1, 3650, '有效天数'), modelIds, resolutionKeys };
  });
  if (config.enabled && !config.prizes.some(x => x.weight > 0 && x.stock !== 0)) fail('至少需要一个可抽取奖项');
  return config;
}
export function loadLotteryConfig(dataDir) { return normalizeLotteryConfig(read(path.join(dataDir, 'lottery-config.json'), defaults())); }
export function saveLotteryConfig(dataDir, input, adminId) { const config = normalizeLotteryConfig(input); write(path.join(dataDir, 'lottery-config.json'), { ...config, updatedBy: String(adminId), updatedAt: new Date().toISOString() }); return config; }
function stateFor(dataDir) { const state = read(path.join(dataDir, 'lottery-draws.json'), { version: 1, draws: [] }); if (!Array.isArray(state.draws)) throw new Error('抽奖记录不可用'); return state; }
function availablePrizes(config, state) { return config.prizes.filter(prize => prize.weight > 0 && (prize.stock < 0 || state.draws.filter(draw => draw.prize.id === prize.id).length < prize.stock)); }
function publicDraw(draw) { return { id: draw.id, prize: { name: draw.prize.name, type: draw.prize.type, amount: draw.prize.amount, validDays: draw.prize.validDays, modelIds: draw.prize.modelIds, resolutionKeys: draw.prize.resolutionKeys }, status: draw.status, createdAt: draw.createdAt }; }
export function getLotteryStatus(dataDir, userId, now = Date.now()) {
  const config = loadLotteryConfig(dataDir), state = stateFor(dataDir), date = todayKey(new Date(now));
  const draws = state.draws.filter(x => x.userId === String(userId));
  const remaining = Math.max(0, config.dailyLimit - draws.filter(x => x.date === date).length);
  const active = config.enabled && (!config.startsAt || Date.parse(config.startsAt) <= now) && (!config.endsAt || Date.parse(config.endsAt) > now);
  const prizes = availablePrizes(config, state), totalWeight = prizes.reduce((sum, x) => sum + x.weight, 0);
  return { enabled: config.enabled, active, title: config.title, dailyLimit: config.dailyLimit, remaining, startsAt: config.startsAt, endsAt: config.endsAt, canDraw: active && remaining > 0 && prizes.length > 0, prizes: prizes.map(x => ({ name: x.name, type: x.type, amount: x.amount, probability: x.weight / totalWeight })), history: draws.slice(-10).reverse().map(publicDraw), checkedAt: new Date(now).toISOString() };
}
export function drawLottery(dataDir, userId, requestId, { now = Date.now(), pick = crypto.randomInt } = {}) {
  if (!/^[a-zA-Z0-9_-]{8,120}$/.test(String(requestId || ''))) fail('抽奖请求编号无效');
  userId = String(userId); const config = loadLotteryConfig(dataDir), state = stateFor(dataDir), date = todayKey(new Date(now));
  let draw = state.draws.find(x => x.userId === userId && x.requestId === requestId), reused = Boolean(draw);
  if (!draw) {
    if (!config.enabled) fail('抽奖暂未开放', 403);
    if ((config.startsAt && Date.parse(config.startsAt) > now) || (config.endsAt && Date.parse(config.endsAt) <= now)) fail('当前不在活动时间内', 403);
    if (state.draws.filter(x => x.userId === userId && x.date === date).length >= config.dailyLimit) fail('今日抽奖次数已用完', 409);
    const prizes = availablePrizes(config, state), weight = prizes.reduce((sum, x) => sum + x.weight, 0); if (!weight) fail('奖品已抽完', 409);
    let value = pick(weight); let prize = prizes.find(x => { value -= x.weight; return value < 0; }); if (!prize) throw new Error('抽奖结果无效');
    draw = { id: 'draw_' + crypto.randomUUID(), userId, requestId, date, prize: { ...prize }, status: 'pending', createdAt: new Date(now).toISOString() }; state.draws.push(draw);
    // Reserve the attempt and prize before granting. A retry resumes this same draw.
    write(path.join(dataDir, 'lottery-draws.json'), state);
  }
  if (draw.status !== 'completed') {
    const prize = draw.prize, expiresAt = new Date(Date.parse(draw.createdAt) + prize.validDays * 86400000).toISOString();
    if (prize.type === 'credits') grantCreditLot(dataDir, userId, { sourceId: draw.id, type: 'promo', credits: prize.amount, validDays: prize.validDays, expiresAt });
    if (prize.type === 'times') grantTimesCardLot(dataDir, userId, { sourceId: draw.id, count: prize.amount, validDays: prize.validDays, modelIds: prize.modelIds, resolutionKeys: prize.resolutionKeys, expiresAt });
    recordLedgerOnce(dataDir, { userId, jobId: draw.id, chargeType: 'lottery_reward', type: prize.type === 'credits' ? 'credit' : 'reward', amount: prize.type === 'credits' ? prize.amount : 0, reason: '抽奖：' + prize.name, idempotencyKey: draw.id, meta: { prizeType: prize.type, amount: prize.amount } });
    draw.status = 'completed'; write(path.join(dataDir, 'lottery-draws.json'), state);
  }
  return { ok: true, reused, draw: publicDraw(draw), ...getLotteryStatus(dataDir, userId, now) };
}
