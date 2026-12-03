const literal = value => ({ type: 'literal', value })
const variable = name => ({ type: 'variable', name })
const binary = (op, left, right) => ({ op, args: [left, right] })
const ifThen = (condition, thenValue, elseValue) => ({ op: 'if', condition, then: thenValue, else: elseValue })

function finiteNonNegative(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

function nestedResolutionRule(rows, fallback) {
  return rows.reduceRight((result, [resolution, expression]) => ifThen(
    binary('==', variable('resolution'), literal(resolution)),
    expression,
    result,
  ), fallback)
}

export function buildVideoResourcePricingRule(rates = {}, { includeReferenceVideoDuration = true } = {}) {
  const rows = Object.entries(rates)
    .map(([resolution, row]) => [String(resolution), row])
    .filter(([, row]) => finiteNonNegative(row?.withoutReferenceVideo) !== null && finiteNonNegative(row?.withReferenceVideo) !== null)
  if (!rows.length) throw new Error('视频价格至少需要一个有效分辨率费率')
  const expressions = rows.map(([resolution, row]) => {
    const duration = variable('duration')
    const referenceDuration = includeReferenceVideoDuration ? variable('referenceVideoSeconds') : literal(0)
    const withoutReference = binary('multiply', literal(Number(row.withoutReferenceVideo)), duration)
    const withReference = binary('multiply', literal(Number(row.withReferenceVideo)), binary('add', duration, referenceDuration))
    return [resolution, ifThen(binary('>', variable('referenceVideoCount'), literal(0)), withReference, withoutReference)]
  })
  return {
    category: 'video',
    mode: 'formula',
    expression: nestedResolutionRule(expressions, expressions[0][1]),
  }
}
