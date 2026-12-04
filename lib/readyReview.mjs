export const bulkAttributeNames = [
 'Player/Athlete','Team','Set','Season','Card Number','Parallel/Variety',
 'Insert Set','Serial Number','Print Run','Features'
]

export function readyPriceEvidence(recommendation, basis, compSource, explicitConfidence) {
 const supportedConfidence = ['high','medium','low'].includes(explicitConfidence) ? explicitConfidence : null
 const trustedSource = typeof compSource === 'string' && /^https:\/\/(?:www\.)?cardladder\.com(?:\/|$)/i.test(compSource)
 const level = !Number.isFinite(recommendation) || recommendation<=0
  ? 'low'
  : supportedConfidence || (trustedSource ? 'high' : 'medium')
 return {level, note:basis || (level==='low'?'No supported asking price yet.':'Saved asking price. Source confidence was not recorded.')}
}

export function mergeReadyEdits(existing, edits, approved) {
 const attributes = {...existing.attributes}
 for (const name of bulkAttributeNames) if (Object.hasOwn(edits.attributes || {},name)) attributes[name] = edits.attributes[name]
 const next = {...existing, attributes, title:edits.title, price:edits.price}
 if (existing.title !== edits.title) next.duplicateAcknowledged = []
 if (existing.price !== edits.price) next.priceSource = 'Your edited asking price'
 if (next.format==='fixed' && next.price>20 && next.shippingProfileId==='271539890012') {
  next.shippingProfileId='271651693012'
  next.package={...next.package,height:next.package.height||2,weightOz:Math.max(next.package.weightOz||0,5)}
 }
 next.checks=Object.fromEntries(['images','identity','copy','attributes','terms'].map(key=>[key,approved]))
 return next
}
