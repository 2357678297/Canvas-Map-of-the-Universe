const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

export function chineseOrdinal(index) {
  const value = Number(index) + 1
  if (!Number.isInteger(value) || value < 1) return String(value || 1)
  if (value < 10) return CHINESE_DIGITS[value]
  if (value === 10) return '十'
  if (value < 20) return `十${CHINESE_DIGITS[value - 10]}`
  if (value === 20) return '二十'
  return String(value)
}

export function chatAttachmentLabel(index) {
  return `图${chineseOrdinal(index)}`
}

export function restoreChatAttachments(files, cache = []) {
  return files.flatMap((item, index) => {
    const original = item.attachmentId ? cache.find(f=>f.attachmentId===item.attachmentId) : cache[index]
    const name = item.originalName || item.name || `附件${index+1}`
    const attachmentId = item.attachmentId || original?.attachmentId || crypto.randomUUID()
    const type = item.type === 'image' ? 'image/png' : item.type || original?.type || (item.kind==='video'?'video/mp4':'image/png')
    if (item.assetId && item.url && !item.url.startsWith('blob:')) {
      const {file, previewFailed, ...stored} = item
      return [{...stored, name, attachmentId, type, previewUrl:item.previewUrl && !item.previewUrl.startsWith('blob:') ? item.previewUrl : item.url}]
    }
    const file = item.file || original?.file
    if (!file) return []
    const url = URL.createObjectURL(file)
    return [{...original, file, name, attachmentId, type:file.type || type, url, previewUrl:url}]
  })
}

export function isChatImageAttachment(item) {
  return String(item?.type || item?.file?.type || '').startsWith('image/')
}

export function chatAttachmentDisplayName(item, index, imageIndex) {
  if (isChatImageAttachment(item)) return chatAttachmentLabel(imageIndex ?? index)
  return String(item?.originalName || item?.name || '附件').slice(0, 15)
}

export function buildChatImageMentionBindings(attachments, mentions = []) {
  const imageAttachments = (attachments || []).filter(isChatImageAttachment)
  const orderById = new Map(imageAttachments.map((item, index) => [String(item.attachmentId), index]))
  return (mentions || []).map(mention => {
    const attachmentId = String(mention?.attachmentId || mention?.id || '')
    const order = orderById.get(attachmentId)
    if (order === undefined) return null
    return {
      mentionId: String(mention.mentionId || mention.id || attachmentId),
      attachmentId,
      label: chatAttachmentLabel(order),
      order,
    }
  }).filter(Boolean)
}

