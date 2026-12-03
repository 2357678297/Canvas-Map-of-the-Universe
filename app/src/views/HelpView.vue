<template>
  <div class="chat-page" :class="theme">
    <div class="chat-layout">
      <!-- Sidebar -->
      <aside class="chat-sidebar">
        <div class="sb-header">
          <span class="sb-title">💬 对话</span>
          <button class="sb-new" @click="newChat">＋ 新对话</button>
        </div>
        <div class="sb-list">
          <div v-for="(s, i) in sessions" :key="s.id"
            class="sb-item" :class="{ active: s.id === currentId }"
            @click="switchSession(s.id)">
            <span class="sb-item-title">{{ s.title || '新对话' }}</span>
            <button class="sb-del" @click.stop="delSession(i)">✕</button>
          </div>
        </div>
        <div class="sb-footer">
          <span class="sb-info">walangx AI 助手</span>
        </div>
      </aside>

      <!-- Main -->
      <main class="chat-main">
        <div class="chat-messages" ref="msgRef">
          <div v-if="!currentSession?.messages?.length" class="chat-empty">
            <div class="empty-icon">💬</div>
            <h3>有什么可以帮你的？</h3>
            <p class="empty-hints">
              询问定价、使用指南，或让我帮你写生图提示词
            </p>
            <div class="quick-ask">
              <button v-for="q in quickQuestions" :key="q" class="qa-btn" @click="sendQuick(q)">{{ q }}</button>
            </div>
          </div>

	          <div v-for="(msg, i) in currentSession?.messages" :key="i"
	            class="msg-row" :class="'msg--' + msg.role">
	            <div class="msg-av">{{ msg.role === 'user' ? 'U' : 'AI' }}</div>
	            <div class="msg-bubble">
	              <details v-if="msg.role === 'assistant' && msg.reasoning" class="msg-reasoning">
	                <summary>💭 思考过程 <span class="reasoning-dot" v-if="loading && i === currentSession.messages.length-1 && !msg.content">...</span></summary>
	                <div class="msg-text reasoning-text" v-html="renderMsg(msg.reasoning)"></div>
	              </details>
	              <div class="msg-text" v-html="renderMsg(msg.content)"></div>
	            </div>
	          </div>

          <div v-if="loading" class="msg-row msg--assistant">
            <div class="msg-av">AI</div>
            <div class="msg-bubble">
              <div class="msg-typing"><span></span><span></span><span></span></div>
            </div>
          </div>
        </div>

        <div class="chat-input-bar">
          <textarea v-model="inputText" class="chat-input"
            placeholder="输入消息，Enter 发送，Shift+Enter 换行"
            @keydown.enter.exact.prevent="send" rows="1"
            :disabled="loading" ref="inputRef"></textarea>
          <button class="chat-send" @click="send" :disabled="!inputText.trim() || loading">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>
          </button>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, nextTick } from 'vue'

const theme = ref('dark')
const inputText = ref('')
const loading = ref(false)
const sessions = ref([{ id: Date.now(), title: '', messages: [] }])
const currentId = ref(sessions.value[0].id)
const msgRef = ref(null)
const inputRef = ref(null)

const currentSession = computed(() => sessions.value.find(s => s.id === currentId.value))

const quickQuestions = [
  '通义万相多少钱',
  '白银会员有什么权益',
  '帮我写一个香水产品图prompt',
  'AI编辑怎么用',
]

function newChat() {
  sessions.value.unshift({ id: Date.now(), title: '', messages: [] })
  currentId.value = sessions.value[0].id
}

function switchSession(id) {
  currentId.value = id
}

function delSession(i) {
  sessions.value.splice(i, 1)
  if (!sessions.value.length) newChat()
  else if (currentId.value === sessions.value[i]?.id) currentId.value = sessions.value[0].id
}

function renderMsg(text) {
  return (text || '').replace(/\n/g, '<br>')
}

function sendQuick(q) {
  inputText.value = q
  send()
}

function scrollToBottom() {
  nextTick(() => {
    if (msgRef.value) msgRef.value.scrollTop = msgRef.value.scrollHeight
  })
}

async function send() {
  const text = inputText.value.trim()
  if (!text || loading.value) return

  const session = currentSession.value
  if (!session) return

  session.messages.push({ role: 'user', content: text })
  session.title = session.title || text.slice(0, 30)
  inputText.value = ''
  loading.value = true
  scrollToBottom()

  try {
    const body = session.messages.map(m => ({ role: m.role, content: m.content }))
    // 获取 token，如果过期则尝试刷新
    let token = localStorage.getItem('preview_token') || localStorage.getItem('token') || ''
    const refreshToken = localStorage.getItem('refreshToken') || ''
    if (token && refreshToken) {
      // 尝试解析 token 检查是否过期
      try {
        const payload = JSON.parse(atob(token.split('.')[1]))
        if (payload.exp * 1000 < Date.now()) {
          // token 过期，尝试刷新
          const rr = await fetch('/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken })
          })
          if (rr.ok) {
            const rd = await rr.json()
            token = rd.accessToken
            localStorage.setItem('preview_token', token)
            localStorage.setItem('token', token)
            localStorage.setItem('refreshToken', rd.refreshToken)
          }
        }
      } catch {}
    }
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ messages: body, sessionId: session.id }),
    })

    if (!res.ok) throw new Error('请求失败')

	    // 先插入占位消息，让流式内容实时可见
	    session.messages.push({ role: 'assistant', content: '', reasoning: '' })

	    const reader = res.body.getReader()
	    const decoder = new TextDecoder()
	    let buffer = ''
	    let reply = ''
	    let thinking = ''

	    while (true) {
	      const { done, value } = await reader.read()
	      if (done) break
	      buffer += decoder.decode(value, { stream: true })
	      const lines = buffer.split('\n')
	      buffer = lines.pop() || ''
	      for (const line of lines) {
	        if (line.startsWith('data: ')) {
	          const data = line.slice(6).trim()
	          if (data === '[DONE]') continue
	          try {
	            const parsed = JSON.parse(data)
	            if (parsed.reasoning) {
	              thinking += parsed.reasoning
	              const lastMsg = session.messages[session.messages.length - 1]
	              if (lastMsg?.role === 'assistant') lastMsg.reasoning = thinking
	              scrollToBottom()
	            }
	            if (parsed.content) {
	              reply += parsed.content
	              const lastMsg = session.messages[session.messages.length - 1]
	              if (lastMsg?.role === 'assistant') lastMsg.content = reply
	              scrollToBottom()
	            }
	            if (parsed._cost) {
	              // 积分信息暂存，最终消息替换时保留
	              const lastMsg = session.messages[session.messages.length - 1]
	              if (lastMsg?.role === 'assistant') lastMsg._cost = parsed._cost
	            }
	          } catch {}
	        }
	      }
	    }

	    // 如果最终没有内容，移除占位消息
	    const lastMsg = session.messages[session.messages.length - 1]
	    if (!reply && !thinking && lastMsg?.role === 'assistant') {
	      session.messages.pop()
	    }
  } catch (e) {
    session.messages.push({ role: 'assistant', content: '抱歉，出错了：' + e.message })
  }

  loading.value = false
  scrollToBottom()
}
</script>

<style scoped>
.chat-page {
  height: 100vh; display: flex; background: var(--shell, #000);
  color: var(--tx, #f5f5f7); font-family: system-ui, -apple-system, sans-serif;
}
.chat-layout { display: flex; width: 100%; height: 100%; }

/* Sidebar */
.chat-sidebar {
  width: 260px; flex-shrink: 0; display: flex; flex-direction: column;
  border-right: 1px solid rgba(255,255,255,.08);
  background: rgba(255,255,255,.02);
}
.sb-header { padding: 20px 16px 12px; display: flex; align-items: center; justify-content: space-between; }
.sb-title { font-size: 15px; font-weight: 700; }
.sb-new { font-size: 12px; padding: 4px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,.1); background: transparent; color: var(--tx); cursor: pointer; }
.sb-new:hover { background: rgba(255,255,255,.06); }
.sb-list { flex: 1; overflow-y: auto; padding: 0 8px; }
.sb-item { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-radius: 8px; cursor: pointer; margin-bottom: 2px; font-size: 13px; }
.sb-item:hover { background: rgba(255,255,255,.04); }
.sb-item.active { background: rgba(124,58,237,.2); color: #7dd3fc; }
.sb-item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.sb-del { opacity: 0; font-size: 10px; padding: 2px 4px; border: none; background: transparent; color: var(--td); cursor: pointer; border-radius: 4px; }
.sb-item:hover .sb-del { opacity: 1; }
.sb-footer { padding: 12px 16px; font-size: 11px; color: var(--td); border-top: 1px solid rgba(255,255,255,.06); }

/* Main */
.chat-main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.chat-messages { flex: 1; overflow-y: auto; padding: 32px 24px 80px; scroll-behavior: smooth; }

/* Empty state */
.chat-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; gap: 12px; }
.empty-icon { font-size: 48px; opacity: .4; }
.chat-empty h3 { font-size: 20px; font-weight: 600; margin: 0; }
.empty-hints { font-size: 13px; color: var(--td); max-width: 400px; line-height: 1.6; }
.quick-ask { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 8px; }
.qa-btn { font-size: 12px; padding: 6px 16px; border-radius: 9999px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04); color: var(--td); cursor: pointer; transition: all .2s; }
.qa-btn:hover { border-color: rgba(124,58,237,.4); color: #7dd3fc; background: rgba(124,58,237,.08); }

/* Messages */
.msg-row { display: flex; gap: 12px; margin-bottom: 20px; max-width: 720px; }
.msg-row.msg--user { flex-direction: row-reverse; margin-left: auto; }
.msg-av { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; flex-shrink: 0; }
.msg--assistant .msg-av { background: linear-gradient(135deg, #7c3aed, #6366f1); color: #fff; }
.msg--user .msg-av { background: rgba(255,255,255,.1); color: var(--tx); }
.msg-bubble { padding: 12px 16px; border-radius: 16px; font-size: 14px; line-height: 1.7; max-width: 600px; }
.msg--assistant .msg-bubble { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.06); }
.msg--user .msg-bubble { background: rgba(124,58,237,.2); border: 1px solid rgba(124,58,237,.2); color: #e2e8f0; }
.msg-text { word-break: break-word; }

/* Reasoning / 思考过程 */
.msg-reasoning {
  margin-bottom: 10px; padding: 10px 12px; border-radius: 10px;
  background: rgba(124,58,237,.06); border: 1px solid rgba(124,58,237,.12);
  font-size: 12px; color: var(--td);
}
.msg-reasoning summary {
  cursor: pointer; font-weight: 600; color: rgba(124,58,237,.8); user-select: none;
  display: flex; align-items: center; gap: 4px;
}
.msg-reasoning summary:hover { color: rgba(124,58,237,1); }
.reasoning-dot { font-size: 14px; animation: typing 1.4s ease-in-out infinite; }
.reasoning-text { margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(124,58,237,.08); opacity: .85; line-height: 1.6; }

/* Typing */
.msg-typing { display: flex; gap: 4px; padding: 4px 0; }
.msg-typing span { width: 6px; height: 6px; border-radius: 50%; background: rgba(255,255,255,.3); animation: typing 1.4s ease-in-out infinite; }
.msg-typing span:nth-child(2) { animation-delay: .2s; }
.msg-typing span:nth-child(3) { animation-delay: .4s; }
@keyframes typing { 0%,60%,100% { opacity: .3; transform: scale(1); } 30% { opacity: 1; transform: scale(1.2); } }

/* Input */
.chat-input-bar {
  display: flex; align-items: flex-end; gap: 8px;
  padding: 32px 24px 24px; border-top: 1px solid rgba(255,255,255,.06);
}
.chat-input {
  flex: 1; padding: 10px 16px; border-radius: 12px; border: 1px solid rgba(255,255,255,.1);
  background: rgba(255,255,255,.04); color: var(--tx); font-size: 14px; line-height: 1.5;
  resize: none; outline: none; font-family: inherit; max-height: 120px; min-height: 44px;
}
.chat-input:focus { border-color: rgba(124,58,237,.4); }
.chat-input::placeholder { color: rgba(255,255,255,.2); }
.chat-send {
  width: 44px; height: 44px; border-radius: 12px; border: none;
  background: linear-gradient(135deg, #7c3aed, #6366f1); color: #fff;
  display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
}
.chat-send:disabled { opacity: .4; cursor: not-allowed; }
.chat-send:hover:not(:disabled) { opacity: .9; }

/* Light */
.light .chat-page { background: #f5f5f7; color: #1d1d1f; }
.light .chat-sidebar { border-color: rgba(0,0,0,.08); background: rgba(255,255,255,.6); }
.light .sb-new { border-color: rgba(0,0,0,.12); color: #1d1d1f; }
.light .sb-item.active { background: rgba(124,58,237,.1); color: #6c5ce7; }
.light .msg--assistant .msg-bubble { background: #fff; border-color: rgba(0,0,0,.08); }
.light .msg--user .msg-bubble { background: rgba(108,92,231,.1); border-color: rgba(108,92,231,.15); color: #1d1d1f; }
.light .chat-input { background: #fff; border-color: rgba(0,0,0,.1); color: #1d1d1f; }
.light .qa-btn { border-color: rgba(0,0,0,.1); color: #666; }
.light .qa-btn:hover { border-color: rgba(108,92,231,.3); color: #6c5ce7; }

/* Theme contract bridge for the support conversation. */
.chat-page{background:var(--ui-background,#0B1220);color:var(--ui-text,#F4F6FA)}
.chat-page .chat-sidebar{background:var(--ui-surface,#111827);border-color:var(--ui-border,#354258)}
.chat-page .sb-item.active{background:color-mix(in srgb,var(--ui-action,#2563EB) 18%,var(--ui-surface,#111827));color:var(--ui-link,#8AB4FF)}
.chat-page .qa-btn:hover{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 52%,transparent);color:var(--ui-link,#8AB4FF);background:color-mix(in srgb,var(--ui-action,#2563EB) 8%,transparent)}
.chat-page .msg--assistant .msg-av,.chat-page .chat-send{background:linear-gradient(135deg,var(--ui-action,#2563EB),var(--ui-link,#8AB4FF));color:var(--ui-on-action,#fff)}
.chat-page .msg--user .msg-bubble{background:color-mix(in srgb,var(--ui-action,#2563EB) 16%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 28%,transparent);color:var(--ui-text,#F4F6FA)}
.chat-page .msg-reasoning{background:color-mix(in srgb,var(--ui-action,#2563EB) 6%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 18%,transparent)}
.chat-page .msg-reasoning summary{color:var(--ui-link,#8AB4FF)}
.chat-page .msg-reasoning summary:hover{color:var(--ui-action,#2563EB)}
.chat-page .chat-input:focus{border-color:var(--ui-focus,#8AB4FF);box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-focus,#8AB4FF) 20%,transparent)}
.chat-page .sb-footer{font-size:var(--ui-font-small,12px);color:var(--ui-muted,#B6C0CF)}
:global([data-theme="light"]) .chat-page.light{background:var(--ui-background,#F2F4F7);color:var(--ui-text,#172033)}
:global([data-theme="light"]) .chat-page.light .chat-sidebar{background:var(--ui-surface,#fff);border-color:var(--ui-border,#D7DDE6)}
:global([data-theme="light"]) .chat-page.light .sb-item.active{background:color-mix(in srgb,var(--ui-action,#2563EB) 10%,#fff);color:var(--ui-link,#1D4ED8)}
:global([data-theme="light"]) .chat-page.light .msg--assistant .msg-av,
:global([data-theme="light"]) .chat-page.light .chat-send{background:var(--ui-action,#2563EB);color:var(--ui-on-action,#fff)}
:global([data-theme="light"]) .chat-page.light .msg--user .msg-bubble{background:color-mix(in srgb,var(--ui-action,#2563EB) 9%,#fff);border-color:color-mix(in srgb,var(--ui-action,#2563EB) 20%,transparent);color:var(--ui-text,#172033)}
:global([data-theme="light"]) .chat-page.light .chat-input{background:var(--ui-surface,#fff);border-color:var(--ui-border,#D7DDE6);color:var(--ui-text,#172033)}
:global([data-theme="light"]) .chat-page.light .qa-btn{border-color:var(--ui-border,#D7DDE6);color:var(--ui-muted,#536173)}
:global([data-theme="light"]) .chat-page.light .qa-btn:hover{border-color:var(--ui-action,#2563EB);color:var(--ui-link,#1D4ED8)}
</style>
