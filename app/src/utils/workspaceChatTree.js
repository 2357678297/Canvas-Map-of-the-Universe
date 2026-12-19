export function nextChatTitle(current, archives, fork) {
  const used = new Set([current, ...archives].map(row => row.title))
  const prefix = fork ? '分支 ' : '会话 '
  let number = archives.length + 1
  while (used.has(prefix + number)) number++
  return prefix + number
}

// Branches contain their own snapshots. A delete removes one row, not its descendants.
export function withoutChatSession(current, archives, id) {
  const active = current.id === id
  const target = active ? current : archives.find(row => row.id === id)
  if (!target) return null
  function reparent(row) {
    if (row.parent !== id) return row
    const {parent, ...child} = row
    if (target.parent && target.parent !== row.id) child.parent = target.parent
    return child
  }
  const remaining = archives.filter(row => row.id !== id).map(reparent)
  if (!active) return { current: reparent(current), archives: remaining }
  // Prefer the parent, then the most recently visited session. Never archive the deleted chat.
  const next = remaining.find(row => row.id === target.parent) || remaining.at(-1)
  if (!next) return { current: null, archives: [], messages: [], summary: '' }
  const {messages, summary, sessionId, ...meta} = next
  return {current:meta, archives:remaining.filter(row=>row.id!==next.id), messages, summary, sessionId}
}
