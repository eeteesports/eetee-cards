import 'server-only'

export async function listingCopyEvidence(db, cardId) {
 const table = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='marketplace_copy_evidence'")
 if (!table.rows.length) return new Map()
 const result = await db.execute(cardId ? {
  sql:'SELECT * FROM marketplace_copy_evidence WHERE card_id=? AND marketplace=?',
  args:[cardId,'ebay']
 } : "SELECT * FROM marketplace_copy_evidence WHERE marketplace='ebay'")
 return new Map(result.rows.map(row => [row.card_id,row]))
}

export function listingEvidenceMessage(evidence) {
 if(evidence.state==='sold')return 'This physical copy was sold on eBay.'
 if(evidence.state==='review')return 'Verify the physical copy against the existing eBay listing.'
 return 'This physical copy already has an eBay listing. Reconcile that listing before relisting.'
}
