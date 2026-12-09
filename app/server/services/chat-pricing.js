export const CHAT_PRICING_TIERS = Object.freeze([
  { feature: "chat-short", max: 1500, defaultCost: 3 },
  { feature: "chat-mid", max: 4000, defaultCost: 6 },
  { feature: "chat-long", max: 8000, defaultCost: 10 },
])

function nonNegativeNumber(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback
}

function readFeatureCost(store, tier) {
  const legacyTierValue = store?._tiers?.[tier.feature]?.free
  return nonNegativeNumber(store?.[tier.feature] ?? legacyTierValue, tier.defaultCost)
}

function hasFeatureCost(store, feature) {
  return store?.[feature] !== undefined || store?._tiers?.[feature]?.free !== undefined
}

export function resolveChatPricing(pricingStore = {}) {
  const [shortTier, midTier, longTier] = CHAT_PRICING_TIERS
  const tier1Cost = readFeatureCost(pricingStore, shortTier)
  const isLegacyTwoTierStore = !hasFeatureCost(pricingStore, midTier.feature)
  const tier2Cost = isLegacyTwoTierStore && hasFeatureCost(pricingStore, longTier.feature)
    ? readFeatureCost(pricingStore, { ...midTier, feature: longTier.feature })
    : readFeatureCost(pricingStore, midTier)
  const storedTier3Cost = readFeatureCost(pricingStore, longTier)
  const isUnversionedClonedMiddleTier = Number(pricingStore?._chatPricingSchema || 0) < 3
    && tier2Cost === midTier.defaultCost
    && storedTier3Cost === midTier.defaultCost
  const tier3Cost = isLegacyTwoTierStore || isUnversionedClonedMiddleTier
    ? longTier.defaultCost
    : storedTier3Cost
  return {
    tier1Max: shortTier.max,
    tier2Max: midTier.max,
    tier3Max: longTier.max,
    tier1Cost,
    tier2Cost,
    tier3Cost,
    tiers: CHAT_PRICING_TIERS.map((tier, index) => ({
      feature: tier.feature,
      max: tier.max,
      cost: [tier1Cost, tier2Cost, tier3Cost][index],
    })),
  }
}

export function calcChatCreditByReplyLength(replyLength, pricing = {}) {
  const resolved = resolveChatPricing({
    "chat-short": pricing.tier1Cost,
    "chat-mid": pricing.tier2Cost,
    "chat-long": pricing.tier3Cost,
  })
  const replyLen = Math.max(0, Number(replyLength) || 0)
  const { tier1Max, tier2Max, tier3Max, tier1Cost, tier2Cost, tier3Cost } = resolved
  if (replyLen <= tier1Max) return { total: tier1Cost, tier: `<=${tier1Max}`, base: tier1Cost, extra: 0, replyLen }
  if (replyLen <= tier2Max) return { total: tier2Cost, tier: `${tier1Max}-${tier2Max}`, base: tier2Cost, extra: 0, replyLen }
  if (replyLen <= tier3Max) return { total: tier3Cost, tier: `${tier2Max}-${tier3Max}`, base: tier3Cost, extra: 0, replyLen }
  return { total: tier3Cost, tier: `>${tier3Max}(cap)`, base: tier3Cost, extra: 0, replyLen }
}
