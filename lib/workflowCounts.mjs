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

// listingConflicts coalesces requests for the seller's listings and reuses them
// across cards. A similar title is not proof of an existing physical copy.
export async function excludeListedCopies(cards,listingConflicts,countsOnly=false) {
  const alreadyListed=await Promise.all(cards.map(async card=>{
    if(card.externalListing) return ['active','scheduled'].includes(card.externalListing.state)
    if(countsOnly && !toList(card)) return false
    if(['published','publishing','uncertain'].includes(card.draftStatus)) return false
    try {
      const matches=await listingConflicts(countsOnly?'':card.title||'',card.id,{copyId:card.copyId},card.acknowledged||[])
      if(!countsOnly&&matches.length)card.matches=[...new Map([...(card.matches||[]),...matches].filter(m=>!m.sameCopy).map(m=>[m.id,m])).values()]
      return matches.some(match=>match.sameCopy)
    } catch {
      // Fall back to saved evidence if the same live check is offline in Ready.
      return false
    }
  }))
  return cards.filter((_,index)=>!alreadyListed[index])
}
