function probeItems(result) {
  return Array.isArray(result?.items) ? result.items.filter(item => item?.operation) : []
}

// A partial retry is useful only after at least one item already passed. When
// everything failed (or no result exists), rerun the complete declared plan so
// that a stale/incomplete response cannot accidentally become publishable.
export function retryFailedProbeOperations(result) {
  const items = probeItems(result)
  if (!items.some(item => item.ok === true)) return []
  return [...new Set(items.filter(item => item.ok !== true).map(item => String(item.operation)))]
}

// Merge a subset response back into the complete result. Publication is based
// on every item in the merged declared plan, never on the retried subset alone.
export function mergeConnectionProbeResults(previous, fresh) {
  const previousItems = probeItems(previous)
  const freshItems = probeItems(fresh)
  const freshByOperation = new Map(freshItems.map(item => [String(item.operation), item]))
  const previousOperations = new Set(previousItems.map(item => String(item.operation)))
  const items = [
    ...previousItems.map(item => freshByOperation.get(String(item.operation)) || item),
    ...freshItems.filter(item => !previousOperations.has(String(item.operation))),
  ]
  return {
    ...(previous || {}),
    ...(fresh || {}),
    items,
    ok: items.length > 0 && items.every(item => item.ok === true),
  }
}
