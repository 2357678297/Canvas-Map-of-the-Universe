import { getUserBillingOverview } from '../services/billing-wallet-service.js';
import { getLotteryStatus, drawLottery, loadLotteryConfig, saveLotteryConfig } from '../services/lottery-service.js';

export function registerAccountCardRoutes(app, { dataDir, users, requireAuth, requireAdmin }) {
  const handle = operation => (req, res) => { try { const user = users.findById(req.user.id); if (!user) return res.status(404).json({ error: '用户不存在' }); res.json(operation(req, user)); } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : '账户卡片服务暂不可用，请稍后重试' }); } };
  app.get('/api/agent/account/quotas', requireAuth, handle((_req, user) => {
    const summary = getUserBillingOverview(dataDir, user, users).timesCards;
    return { checkedAt: new Date().toISOString(), totalRemaining: summary.totalRemaining, reserved: summary.reserved, nearestExpiry: summary.nearestExpiry, lots: summary.lots.map(({ id, skuCode, granted, remaining, reserved, available, expiresAt, expired, status, modelIds, resolutionKeys, maxDurationSeconds }) => ({ id, skuCode, granted, remaining, reserved, available, expiresAt, expired, status, modelIds, resolutionKeys, maxDurationSeconds })) };
  }));
  app.get('/api/agent/lottery', requireAuth, handle((_req, user) => getLotteryStatus(dataDir, user.id)));
  app.post('/api/agent/lottery/draw', requireAuth, handle((req, user) => drawLottery(dataDir, user.id, req.body?.requestId)));
  app.get('/api/admin/lottery-config', requireAuth, requireAdmin, handle(() => ({ config: loadLotteryConfig(dataDir) })));
  app.put('/api/admin/lottery-config', requireAuth, requireAdmin, handle((req, user) => ({ config: saveLotteryConfig(dataDir, req.body?.config, user.id) })));
}
