export function parseByteRange(rangeHeader, totalBytes) {
  const total = Math.max(0, Number(totalBytes) || 0)
  if (!rangeHeader) return null
  const match = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i)
  if (!match || total <= 0) return { unsatisfiable: true }

  const rawStart = match[1]
  const rawEnd = match[2]
  if (!rawStart && !rawEnd) return { unsatisfiable: true }

  let start
  let end
  if (!rawStart) {
    const suffixLength = Number(rawEnd)
    if (!(suffixLength > 0)) return { unsatisfiable: true }
    start = Math.max(0, total - suffixLength)
    end = total - 1
  } else {
    start = Number(rawStart)
    end = rawEnd ? Number(rawEnd) : total - 1
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= total || end < start) {
    return { unsatisfiable: true }
  }
  return { start, end: Math.min(end, total - 1) }
}
