export function accountCardIntent(text) {
  const input = String(text || '').trim();
  if (!input || input.length > 4000) return '';
  if (/别人|其他用户|其它用户|其他账号|另一个账号|他的|她的|不要|别查|关闭|后台|配置|怎么实现|如何实现/.test(input)) return '';
  if (/卡密|兑换码|兑换卡/.test(input)) return 'redeem';
  if (/抽奖|抽一(?:次|张)|幸运抽/.test(input)) return 'lottery';
  // 查询词可能出现在创作文案里；这类任务继续走正常对话。
  if (/文案|海报|宣传图|广告图|提示词|prompt|教程|教学|脚本|翻译|润色|改写|设计|开发|代码|接口|页面|\bUI\b/iu.test(input)) return '';
  if (/^(?:请|帮我|给我|我要|我想|现在|立即|麻烦)*(?:生成|制作|绘制|画|做).{0,24}(?:图片|图像|照片|封面|素材|图画)/u.test(input)) return '';
  if (/充值|购买|订阅|套餐|价格|多少钱|费用/.test(input) && !/剩余|可用|余额|查询.*额度/.test(input)) return '';
  const operation = input.replace(/\s+/gu, '');
  if (/次数卡|次卡|次数(?:额度|余额|余量)|模型.*(?:额度|剩余次数)|(?:查|剩余|还有|可用).*(?:模型次数|免费次数)/u.test(operation)) return 'quota';
  // 日常问法不必带“卡”：次数额度呢、还剩几次、还能生成几次。
  if (/(?:还剩|剩余|剩下|还有|可用|免费|生图|生成).{0,12}(?:次数|(?:多少|几)次)|(?:还能|还可以).{0,12}(?:多少|几)(?:次|张)/u.test(operation)) return 'quota';
  if (/^(?:(?:我的|当前|模型|生图|免费|可用|剩余|剩下))?次数(?:呢|多少|有多少|还剩多少|是多少)?[？?！!。]*$/u.test(operation)) return 'quota';
  return '';
}
export function parseRedeemText(text) {
  const codes = [...new Set(String(text || '').replace(/^\uFEFF/, '').split(/[\s,，;；]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
  if (!codes.length) throw new Error('请输入卡密，或导入 TXT 文件');
  if (codes.length > 20) throw new Error('每批最多兑换 20 张卡密，请分批导入');
  if (codes.some(x => x.length > 160 || /[^a-zA-Z0-9_-]/.test(x))) throw new Error('卡密格式不正确，请使用纯文本，每行一张卡密');
  return codes;
}
export function rewardLabels(grant = {}) {
  const parts = [];
  if (grant.credits > 0) parts.push(`永久积分 +${grant.credits}`);
  if (grant.membershipTier === 'member') parts.push(grant.membershipDays > 0 ? `会员 +${grant.membershipDays} 天` : '会员已生效');
  if (grant.timesCard?.count > 0) parts.push(`次数卡 +${grant.timesCard.count} 次（${(grant.timesCard.modelIds || []).join('、')} / ${(grant.timesCard.resolutionKeys || []).join('、')}）`);
  for (const [key, count] of Object.entries(grant.quotaBonus || {})) if (count > 0) parts.push(`${key.replace(/^channel:/, '')} 额度 +${count} 次`);
  return parts;
}
