// A single measured anchor for the two mutually exclusive floats at the left rail.
export function measureDockFloatSpace({ width, height, top, dock, orb, assistant }) {
  const edge = 12, gap = 16, minWidth = 232
  const visible = box => box && box.right > 0 && box.left < width && box.bottom > 0 && box.top < height && box.width > 0 && box.height > 0
  const rails = [dock, orb].filter(visible)
  let y = Math.max(edge, top)
  let x = Math.max(edge, ...rails.map(box => box.right + gap))
  if (visible(assistant) && width - assistant.right - gap - edge >= minWidth) x = Math.max(x, assistant.right + gap)
  if (width - x - edge < minWidth && rails.length) {
    const below = Math.max(...rails.map(box => box.bottom)) + gap
    const above = Math.min(...rails.map(box => box.top)) - gap
    if (height - below - edge >= 144 || above - y >= 144) {
      // Compact windows may use clear space above/below the rail rather than covering its buttons.
      if (height - below - edge >= above - y) y = Math.max(y, below)
      else height = above + edge
      x = edge
    }
  }
  return { left: Math.ceil(x), top: Math.ceil(y), width: Math.max(0, Math.floor(width - x - edge)), height: Math.max(0, Math.floor(height - y - edge)) }
}
