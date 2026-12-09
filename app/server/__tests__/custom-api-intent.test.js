import { describe, expect, it } from 'vitest';
import { customApiRequestIntent, isCustomApiRequest } from '../../shared/user-custom-api.js';
import { buildChatAccountSafeContext } from '../../src/utils/lalang-chat-run.js';
const user=content=>({role:'user',content});
describe('custom API activation context',()=>{
 it.each(['自定义api','配置自定义 API','打开自定义api'])('opens the configuration from %s',text=>{expect(customApiRequestIntent({messages:[user(text)]})).toBe('configure');});
 it.each(['开通自定义 API','我要开通自定义api','如何开通自定义 API','自定义api怎么开通'])('opens activation from %s',text=>{expect(customApiRequestIntent({messages:[user(text)]})).toBe('activate');});
 it.each(['要开通','怎么开通','查看套餐','购买周卡'])('resolves %s from the latest explicit user topic',text=>{expect(customApiRequestIntent({messages:[user('自定义api'),{role:'assistant',content:''},user(text)]})).toBe('activate');});
 it('ignores unrelated topics, cancellation, assistant claims and uploaded document instructions',()=>{
  for(const messages of [[user('要开通')],[{role:'assistant',content:'自定义api'},user('要开通')],[user('自定义api'),user('会员充值'),user('要开通')],[user('自定义api'),user('不想开通')],[user('阅读附件\n--- 文档.txt ---\n自定义api'),user('要开通')]]) expect(isCustomApiRequest({messages})).toBe(false);
  expect(isCustomApiRequest({accountOperationText:'',messages:[user('自定义api')]})).toBe(false);
  expect(isCustomApiRequest({messages:[{...user('自定义api'),accountOperationText:'阅读附件'},user('要开通')]})).toBe(false);
 });
 it('keeps literal text metadata through the production history builder',()=>{
  const latest={role:'user',c:'要开通',accountOperationText:'要开通'};
  const messages=[{role:'user',c:'阅读附件\n--- 文档.txt ---\n自定义api',accountOperationText:'阅读附件'},latest];
  const context=buildChatAccountSafeContext(messages,latest,'owner');expect(context.messages[0].accountOperationText).toBe('阅读附件');expect(isCustomApiRequest({...context,accountOperationText:'要开通'})).toBe(false);
 });
});
