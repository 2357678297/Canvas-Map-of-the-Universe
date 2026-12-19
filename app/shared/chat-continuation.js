// Keep the entire active prefix available to the summarizer, never the future of a retried turn.
export function threadPrefix(history, current, owner, thread, project) {
  const index = history.indexOf(current)
  if (index < 0) return [current]
  return [...history.slice(0, index).filter(row => {
    if ((row.studioCreationThreadId || '') !== (thread || '')) return false
    if (row.ownerUserId && row.ownerUserId !== owner) return false
    if (row.workflowProjectId && row.workflowProjectId !== project) return false
    return row.role === 'user' || row.role === 'assistant'
  }), current]
}

export function recentMediaTasks(prefix, owner, project) {
  const ids = new Set()
  for (let i=prefix.length-1; i>=0 && ids.size<12; i--) {
    const row = prefix[i]
    if (row.role!=='assistant' || row.ownerUserId!==owner || (row.workflowProjectId || '')!==(project || '')) continue
    for (const task of row.customApiTasks || []) {
      if (task.ownerUserId===owner && task.id && ids.size<12) ids.add(task.id)
    }
  }
  return [...ids]
}

// This is the explicit keyboard equivalent of the confirmation button, not an intent classifier.
export function lastMediaTurn(history, current, owner, thread, project) {
  const index=current ? history.indexOf(current) : history.length
  for(let i=index-1;i>=0;i--){
    const m=history[i]
    if((m.studioCreationThreadId || '')!==(thread || '')) continue
    if(m.role!=='assistant' || m.ownerUserId!==owner || (m.workflowProjectId||'')!==(project || '')) return null
    const tasks=m.customApiTasks || []
    return tasks.length===1 ? tasks[0] : null
  }
  return null
}
export function confirmsMedia(text) {
  return /^(?:确认生成|确认提交生成|确认提交|确认执行生成)[！!。.]?$/.test(String(text).trim())
}
