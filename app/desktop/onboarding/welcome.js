const desktop = window.walangxDesktop
const status = document.querySelector('#activation-status')
const agree = document.querySelector('#agree')
const decline = document.querySelector('#decline')
const consent = document.querySelector('#consent')
const consentLabel = document.querySelector('#consent-label')

function setStatus(message, isError = false) {
  status.textContent = message
  status.dataset.error = String(isError)
}

async function initialize() {
  try {
    const terms = await desktop.getTerms()
    document.querySelector('#development-note').hidden = !terms.development
    for (const [id, value] of [['operator', terms.operator], ['contact', terms.contact]]) {
      const field = document.querySelector('#' + id)
      field.textContent = value || ''
      field.parentElement.hidden = !value
    }
    document.querySelector('#version').textContent = terms.version
    document.querySelector('#effective-date').textContent = terms.effectiveDate
    if (terms.activated) {
      decline.textContent = terms.workbenchReady ? '返回工作台' : '重试启动工作台'
      decline.addEventListener('click', async () => {
        decline.disabled = true
        setStatus('正在打开工作台…')
        try {
          const workbench = await desktop.openWorkbench()
          if (!workbench.ok) setStatus(workbench.error, true)
        } catch {
          setStatus('工作台暂时无法打开，请重试。', true)
        } finally {
          decline.disabled = false
        }
      })
      agree.remove()
      consentLabel.hidden = true
      return
    }
    decline.addEventListener('click', () => desktop.exit())
    consent.disabled = false
    if (terms.pending) {
      agree.textContent = '连接后重试'
      setStatus('已保存你的选择。启用服务可用后，点击下方重试。')
    }
  } catch {
    setStatus('无法读取条款，请重启应用。', true)
    decline.addEventListener('click', () => desktop.exit())
  }
}

agree.addEventListener('click', async () => {
  if (!consent.checked) return
  agree.disabled = true
  decline.disabled = true
  consent.disabled = true
  setStatus('正在连接启用服务…')
  try {
    const result = await desktop.acceptTerms()
    if (!result.ok) {
      agree.textContent = '连接后重试'
      setStatus(result.error, true)
      return
    }
    setStatus('启用成功，正在打开工作台。')
    const workbench = await desktop.openWorkbench()
    if (!workbench.ok) setStatus(workbench.error, true)
  } catch {
    setStatus('工作台暂时无法打开，请重试。', true)
  } finally {
    consent.disabled = false
    agree.disabled = !consent.checked
    decline.disabled = false
  }
})

consent.addEventListener('change', () => { agree.disabled = !consent.checked })

void initialize()
