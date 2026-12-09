import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { drawLottery, getLotteryStatus, loadLotteryConfig, saveLotteryConfig } from '../services/lottery-service.js';
import { billingWalletFiles, getUserBillingOverview, grantTimesCardLot } from '../services/billing-wallet-service.js';
import { generateRedeemCodes, redeemCode } from '../services/membership-service.js';
import { registerAccountCardRoutes } from '../routes/account-cards.js';
import { accountCardIntent, parseRedeemText, rewardLabels } from '../../src/utils/account-cards.js';
import { canDisplayChatBalanceMessage, buildChatAccountSafeContext } from '../../src/utils/lalang-chat-run.js';

let dir, server;
const user = { id: 'account_a', credits: 0, roles: ['user'] };
const prize = (type = 'credits', overrides = {}) => ({ id: 'reward', name: '测试奖励', type, amount: 5, weight: 1, stock: -1, validDays: 30, modelIds: ['image2'], resolutionKeys: ['1K'], ...overrides });
const configure = (overrides = {}) => saveLotteryConfig(dir, { ...loadLotteryConfig(dir), enabled: true, prizes: [prize()], ...overrides }, 'admin');
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walangx-account-cards-')); });
afterEach(async () => { if (server) { await new Promise(r => server.close(r)); server = null; } fs.rmSync(dir, { recursive: true, force: true }); });
describe('lottery reward accounting', () => {
  it('defaults closed and rejects draws without modifying wallets', () => { expect(getLotteryStatus(dir, user.id).enabled).toBe(false); expect(() => drawLottery(dir, user.id, 'request_one')).toThrow('暂未开放'); expect(fs.existsSync(billingWalletFiles(dir).wallets)).toBe(false); });
  it('grants once across retries, records rewards and enforces per-user daily limits', () => { configure(); const a = drawLottery(dir,user.id,'request_one'); expect(a.draw.status).toBe('completed'); expect(a.remaining).toBe(0); expect(drawLottery(dir,user.id,'request_one').reused).toBe(true); expect(getUserBillingOverview(dir,user).promo.totalRemaining).toBe(5); expect(() => drawLottery(dir,user.id,'request_two')).toThrow('次数已用完'); expect(drawLottery(dir,'account_b','request_one').reused).toBe(false); });
  it('issues restricted model times cards and limits prize stock across users', () => { configure({ prizes: [prize('times', { amount: 3, stock: 1 })] }); drawLottery(dir,user.id,'request_one'); const lot = getUserBillingOverview(dir,user).timesCards.lots[0]; expect(lot.available).toBe(3); expect(lot.modelIds).toEqual(['image2']); expect(lot.resolutionKeys).toEqual(['1K']); expect(() => drawLottery(dir,'account_b','request_two')).toThrow('奖品已抽完'); });
  it('resumes a partially granted draw after shutdown without double-granting', () => { configure(); const first = drawLottery(dir,user.id,'request_one'); const f=path.join(dir,'lottery-draws.json'), state=JSON.parse(fs.readFileSync(f)); state.draws[0].status='pending'; fs.writeFileSync(f,JSON.stringify(state)); configure({ enabled:false }); const retry=drawLottery(dir,user.id,'request_one'); expect(retry.draw.id).toBe(first.draw.id); expect(retry.draw.status).toBe('completed'); expect(getUserBillingOverview(dir,user).promo.totalRemaining).toBe(5); });
  it('uses configured weighting, counts a non-winning draw and checks activity time', () => { configure({ prizes:[prize(),prize('none',{id:'none',weight:3})] }); const result=drawLottery(dir,user.id,'request_one',{pick:total=>total-1}); expect(result.draw.prize.type).toBe('none'); expect(result.remaining).toBe(0); expect(getUserBillingOverview(dir,user).promo.totalRemaining).toBe(0); configure({ startsAt:new Date(Date.now()+3600000).toISOString() }); expect(() => drawLottery(dir,'account_b','request_two')).toThrow('活动时间'); });
  it('resets daily count at Beijing midnight and validates configuration', () => { configure(); const a=Date.parse('2026-10-10T15:59:00Z'), b=Date.parse('2026-10-10T16:01:00Z'); drawLottery(dir,user.id,'request_one',{now:a}); expect(getLotteryStatus(dir,user.id,a).remaining).toBe(0); expect(getLotteryStatus(dir,user.id,b).remaining).toBe(1); expect(() => configure({dailyLimit:-1})).toThrow('每日次数'); expect(() => configure({prizes:[prize('times',{modelIds:[]})]})).toThrow('适用模型'); });
  it('fails closed on corrupted state', () => { configure(); fs.writeFileSync(path.join(dir,'lottery-draws.json'),'{bad'); expect(() => drawLottery(dir,user.id,'request_one')).toThrow(); expect(fs.existsSync(billingWalletFiles(dir).wallets)).toBe(false); });
});
describe('account cards interfaces', () => {
  it('parses BOM/TXT, deduplicates and validates batches before mutations', () => { expect(parseRedeemText('\uFEFFwx-123\r\nWX-123\nWX-456')).toEqual(['WX-123','WX-456']); expect(()=>parseRedeemText(Array.from({length:21},(_,i)=>'WX-'+i).join('\n'))).toThrow('20'); expect(()=>parseRedeemText('<script>')).toThrow('格式'); });
  it('redeems real generated Agent vouchers once and reports granted benefits', () => { let current={...user}; const users={findById:()=>current,update:(_id,patch)=>{current={...current,...patch};return current;}}; const card=generateRedeemCodes(dir,{count:1,allowedEntrypoints:['agent'],grant:{credits:8,timesCard:{count:2,modelIds:['image2'],resolutionKeys:['1K'],validDays:30}}},'admin')[0]; const code=parseRedeemText(card.code)[0]; const result=redeemCode(dir,code,user,users,{entrypoint:'agent'}); expect(result.ok).toBe(true); expect(rewardLabels(result.record.grant)).toEqual(expect.arrayContaining(['永久积分 +8'])); expect(redeemCode(dir,code,user,users,{entrypoint:'agent'}).reused).toBe(true); expect(current.credits).toBe(8); expect(getUserBillingOverview(dir,current).timesCards.totalRemaining).toBe(2); });
  it('recognizes account requests and excludes attachment/context commands and other accounts', () => { expect(accountCardIntent('查询模型次数卡额度')).toBe('quota'); expect(accountCardIntent('我要抽奖')).toBe('lottery'); expect(accountCardIntent('兑换卡密')).toBe('redeem'); expect(accountCardIntent('查其他用户的次数卡')).toBe(''); });
  it.each(['次数额度呢?', '次数额度呢？', '次数额度 呢？', '次数余额呢', '次数呢？', '我还有几次？', '还剩多少次', '我还能生成几次？', '我还可以生几张图', '免费次数还有多少'])('routes informal quota question %s to authenticated quota card', text => {
    expect(accountCardIntent(text)).toBe('quota');
  });
  it('keeps quota words in creative requests and other-user questions out of account operations', () => {
    for (const text of ['写一段次数额度查询文案', '设计次数卡海报', '生成一张带次数额度字样的图片', '查询他的次数额度', '别查次数额度', '后台配置次数额度', '帮我生成三张图片', '查看积分余额']) expect(accountCardIntent(text), text).toBe('');
  });
  it('preserves times-card recharge while routing remaining quota queries', () => { expect(accountCardIntent('查看次数卡充值套餐')).toBe(''); expect(accountCardIntent('购买次数卡')).toBe(''); expect(accountCardIntent('查询次数卡套餐剩余额度')).toBe('quota'); });
  it('hides account cards and excludes them from model context after switching users', () => { const message={role:'assistant',c:'private reward',ownerUserId:user.id,accountCard:{ownerUserId:user.id,kind:'quota'}}; expect(canDisplayChatBalanceMessage(message,'account_b')).toBe(false); expect(buildChatAccountSafeContext([message],null,'account_b').messages).toEqual([]); });
  it('requires login, restricts administration and scopes quota queries to the session', async () => {
    grantTimesCardLot(dir,user.id,{sourceId:'first',count:4}); grantTimesCardLot(dir,'account_b',{sourceId:'other',count:99});
    const app=express();app.use(express.json()); const auth=(req,res,next)=>{if(!req.headers['x-user'])return res.status(401).json({error:'login'});req.user={id:req.headers['x-user']};next();};const admin=(req,res,next)=>req.user.id==='admin'?next():res.status(403).json({error:'admin'});
    registerAccountCardRoutes(app,{dataDir:dir,users:{findById:id=>({id,roles:['user'],credits:0})},requireAuth:auth,requireAdmin:admin}); server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
    expect((await fetch(url+'/api/agent/account/quotas')).status).toBe(401);
    const quota=await (await fetch(url+'/api/agent/account/quotas?userId=account_b',{headers:{'x-user':user.id}})).json();expect(quota.totalRemaining).toBe(4);expect(quota.lots[0].sourceId).toBeUndefined();
    expect((await fetch(url+'/api/admin/lottery-config',{headers:{'x-user':user.id}})).status).toBe(403);
    const saved=await fetch(url+'/api/admin/lottery-config',{method:'PUT',headers:{'x-user':'admin','content-type':'application/json'},body:JSON.stringify({config:{...loadLotteryConfig(dir),enabled:true}})});expect(saved.status).toBe(200);
    expect((await fetch(url+'/api/agent/lottery/draw',{method:'POST',headers:{'x-user':user.id,'content-type':'application/json'},body:JSON.stringify({requestId:'browser_test'})})).status).toBe(200);
  });
});
