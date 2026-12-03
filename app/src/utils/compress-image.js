/**
 * 图片压缩工具
 * 限制尺寸和文件大小，防止传给 AI API 时 base64 过大
 */

export async function compressImage(file, opts = {}) {
  const { maxSize = 500 * 1024, maxWidth = 2048, maxHeight = 2048, quality = 0.8 } = opts

  // 如果文件已经在限制内，直接返回
  if (file.size <= maxSize) {
    // 仍然检查尺寸
    return new Promise((resolve) => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        if (img.width <= maxWidth && img.height <= maxHeight) {
          resolve(file)
        } else {
          compressToBlob(img).then(resolve)
        }
      }
      img.onerror = () => resolve(file)
      img.src = url
    })
  }

  return new Promise((resolve) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      compressToBlob(img).then(resolve)
    }
    img.onerror = () => resolve(file)
    img.src = url
  })

  async function compressToBlob(img) {
    let w = img.width, h = img.height
    if (w > maxWidth || h > maxHeight) {
      const ratio = Math.min(maxWidth / w, maxHeight / h)
      w = Math.round(w * ratio)
      h = Math.round(h * ratio)
    }
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, w, h)
    return new Promise((resolve) => {
      canvas.toBlob(blob => {
        if (!blob) return resolve(file)
        const compressed = new File([blob], file.name || 'image.jpg', { type: 'image/jpeg' })
        resolve(compressed)
      }, 'image/jpeg', quality)
    })
  }
}
