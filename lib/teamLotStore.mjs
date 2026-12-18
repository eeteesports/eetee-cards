// Separate from both the scanner mirror and named lot membership. Only a
// later lot reservation can allocate a copy or make it available for sale.
export const teamLotSchema=`CREATE TABLE IF NOT EXISTS ready_team_lots(
 card_id TEXT PRIMARY KEY, copy_id TEXT UNIQUE NOT NULL, team TEXT NOT NULL,
 price_cents INTEGER NOT NULL CHECK(price_cents BETWEEN 1 AND 100000000),
 title TEXT NOT NULL, revision INTEGER NOT NULL)`
export async function teamLotChoices(db,id){
 const exists=(await db.execute("SELECT 1 FROM sqlite_master WHERE name='ready_team_lots' AND type='table'")).rows.length
 if(!exists)return []
 return (await db.execute({sql:"SELECT *, 'teamlot' kind FROM ready_team_lots"+(id?' WHERE card_id=?':''),args:id?[id]:[]})).rows
}
const changed=()=>Object.assign(Error('This copy or its listing changed. Refresh Ready before continuing.'),{status:409})
export async function placeInTeamLot(tx,{cardId,copy,team,priceCents,title,decisionRevision}){
 const run=(sql,...args)=>tx.execute({sql,args})
 const tables=new Set((await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
 const prior=(await run('SELECT * FROM ready_decisions WHERE card_id=?',cardId)).rows[0]
 const card=JSON.parse(copy.data)
 if(!team||!copy.copy_id||card.publicId!==cardId||(prior?.revision||0)!==decisionRevision||
    (prior&&prior.kind!=='reopened')||card.reservedLotId||card.reserved_lot_id||
    ['listed','reserved','sold','gifted','traded','removed','active','scheduled'].includes(card.marketplaceStatus))throw changed()
 if((await run("SELECT 1 FROM marketplace_listing_drafts WHERE card_id=? AND status IN ('published','publishing','uncertain')",cardId)).rows.length||
    (await run('SELECT 1 FROM storefront_copy_locks WHERE copy_id=?',copy.copy_id)).rows.length)throw changed()
 const revision=Math.max(Date.now(),decisionRevision+1)
 if(!tables.has('ready_team_lots'))await tx.execute(teamLotSchema)
 const saved=await run('INSERT OR IGNORE INTO ready_team_lots(card_id,copy_id,team,price_cents,title,revision) VALUES(?,?,?,?,?,?)',
   cardId,copy.copy_id,team,priceCents,title,revision)
 if(!saved.rowsAffected)throw changed()
 const price=priceCents/100
 await run(`UPDATE inventory_lookup_copies SET data=json_set(data,'$.listingType','Bundle','$.teamLot',?,'$.askingPrice',?)
   WHERE source_id=? AND copy_id=?`,team,price,copy.source_id,copy.copy_id)
 for(const table of ['capture_recognition_jobs','capture_review_copies']){
  if(!tables.has(table))continue
  await run(`UPDATE ${table} SET data=json_set(data,'$.disposition','Bundle','$.teamLot',?,'$.ask',?)
   WHERE copy_id=? AND data IS NOT NULL`,team,price,copy.copy_id)
 }
 await run(`UPDATE marketplace_listing_drafts SET status='withdrawn',verified=NULL,revision=revision+1,updated_at=?
  WHERE card_id=? AND status IN ('draft','verified')`,revision,cardId)
 if(tables.has('capture_quantity_checks'))await run("UPDATE capture_quantity_checks SET status='bundle',updated_at=? WHERE card_id=? AND status IN ('waiting','photos','review')",revision,cardId)
 return {cardId,kind:'teamlot',team,price,revision}
}
