/**
 * Short model labels for compact canvas controls.
 * Examples: "Seedance 2.0" → "SD-2", "gptimage2" → "GPT-2", "Nano Banana" → "NB".
 */

const MODEL_SHORT_PREFIX_RULES = [
  [/seed[\s-]*ance/i, 'SD'],
  [/seed[\s-]*ream/i, 'SR'],
  [/gpt[\s-]*image/i, 'GPT'],
  [/nano[\s-]*banana/i, 'NB'],
  [/qwen/i, 'QW'],
  [/kling|可灵/i, 'KL'],
  [/jimeng|即梦/i, 'JM'],
  [/doubao|豆包/i, 'DB'],
  [/wanxiang|wan\s*2/i, 'WAN'],
  [/flux/i, 'FL'],
  [/grok/i, 'GK'],
  [/veo/i, 'VEO'],
  [/hunyuan|混元/i, 'HY'],
  [/cogview/i, 'CV'],
  [/midjourney|\bmj\b/i, 'MJ'],
]

export function shortModelLabel(label) {
  const text = String(label || '').trim()
  if (!text) return ''
  const rule = MODEL_SHORT_PREFIX_RULES.find(([re]) => re.test(text))
  let prefix = ''
  if (rule) {
    prefix = rule[1]
  } else {
    const words = text.split(/[^A-Za-z0-9]+/).filter(Boolean)
    if (words.length >= 2) prefix = (words[0][0] + words[1][0]).toUpperCase()
    else if (words.length === 1 && /^[A-Za-z]/.test(words[0])) prefix = words[0].replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase()
    else prefix = text.slice(0, 2)
  }
  const numMatch = text.match(/(\d+(?:\.\d+)?)/)
  const version = numMatch ? numMatch[1].replace(/\.0+$/, '') : ''
  return version ? `${prefix}-${version}` : prefix
}
