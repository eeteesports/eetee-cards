export const needsAttention = card => ['blocked','uncertain','publishing'].includes(card.status)
export const toList = card => card.status!=='published' && !needsAttention(card)
export const readyCount = cards => new Set(cards.filter(c=>!c.externalListing && toList(c)).map(c=>c.id)).size
export const flaggedCount = (issues,corrections=[]) =>
  new Set([...issues,...corrections].map(item=>item.cardId||item.copyId||item.key)).size

export function processingCount(session, receipts, reviews) {
  if(session.status==='capturing') return 0
  // A flagged capture need not have an inventory receipt yet. Conversely, an
  // earlier imported copy, a bundle or a hold may never have a listing row.
  const done=new Set(receipts.filter(r=>['imported','linked_existing'].includes(r.status)).map(r=>r.card_id))
  for(const review of reviews) {
    if (!review.issue && !review.disposition) continue
    const captureId=review.captureId || receipts.find(r=>r.copy_id===review.copyId)?.card_id ||
      session.cards.find(c=>review.copyId?.endsWith('-'+c.id) || c.front===review.front && c.back===review.back)?.id
    if(captureId) done.add(captureId)
  }
  return session.cards.filter(card=>!done.has(card.id)).length
}
