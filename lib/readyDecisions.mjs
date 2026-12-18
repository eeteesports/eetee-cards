import {teamLotChoices,placeInTeamLot} from './teamLotStore.mjs'
import {publicMetadata} from './cardEditorInput.mjs'
import {isPersonalCollection} from './collectionScope.mjs'
import {readyFacts,holding,readyTitle,checkedTitle} from './readyTerms.mjs'

const fail=(message,status=409)=>Object.assign(Error(message),{status})
const query=(sql,...args)=>({sql,args})

// Independent of the scanner mirror. A later sync must not erase owner decisions.
export const decisionSchema=`CREATE TABLE IF NOT EXISTS ready_decisions(
  card_id TEXT PRIMARY KEY, kind TEXT NOT NULL, price_cents INTEGER, revision INTEGER NOT NULL, title TEXT NOT NULL,
  CHECK (kind IN ('hold','collection','site','ebay','auction','both','reopened'))
)`
export async function decisions(db,id) {
  const exists=await db.execute("SELECT 1 FROM sqlite_master WHERE name='ready_decisions' AND type='table'")
  if(!exists.rows.length) return new Map()
  const rows=await db.execute(query('SELECT * FROM ready_decisions'+(id?' WHERE card_id=?':''),...id?[id]:[]))
  return new Map([...rows.rows,...await teamLotChoices(db,id)].map(r=>[r.card_id,r]))
}

export function decisionPrice(kind,price) {
  if(holding(kind)||kind==='reopened') {
    if(price!=null) throw fail('A private card cannot have listing terms.',400)
    return null
  }
  if(!Number.isFinite(price)||price<.01||price>1000000||Math.abs(price*100-Math.round(price*100))>.000001)
    throw fail('Enter a valid dollar amount with up to two decimals.',400)
  return Math.round(price*100)
}

export async function writeDecision(tx,cardId,kind,price,previous=0,title) {
  if((await teamLotChoices(tx,cardId)).length)throw fail('This copy is designated for Team Lots.')
  const cents=decisionPrice(kind,price)
  const prior=(await tx.execute(query('SELECT * FROM ready_decisions WHERE card_id=?',cardId))).rows[0]
  if((prior?.revision||0)!==previous || (kind==='reopened' ? !holding(prior?.kind) : prior && prior.kind!=='reopened'))
    throw fail('A listing decision already changed. Refresh before continuing.')
  const savedTitle=checkedTitle(kind==='reopened'?prior.title:title)
  const revision=Math.max(Date.now(),previous+1)
  await tx.execute(query(`INSERT INTO ready_decisions VALUES(?,?,?,?,?)
    ON CONFLICT(card_id) DO UPDATE SET kind=excluded.kind,price_cents=excluded.price_cents,revision=excluded.revision,title=excluded.title`,
    cardId,kind,cents,revision,savedTitle))
  return {cardId,kind,revision}
}

// This path never calls AddItem. Reserve and publish on eBay in listingStore instead.
export async function saveLocalDecision(db,{cardId,kind,price,title,revision,decisionRevision,confirmed},cardRevision,checkPhotos,team) {
  if(confirmed!==true || !['site','hold','collection','reopened','teamlot'].includes(kind) || !Number.isSafeInteger(revision))
    throw fail('Confirm a valid inventory or website decision.',400)
  const tx=await db.transaction('write')
  try {
    const read=async(sql,...args)=>(await tx.execute(query(sql,...args))).rows[0]
    const draft=await read("SELECT revision,status FROM marketplace_listing_drafts WHERE card_id=? AND marketplace='ebay'",cardId)
    const edit=await read('SELECT revision FROM storefront_card_edits WHERE card_id=?',cardId)
    const copy=await read("SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE json_extract(data,'$.publicId')=?",cardId)
    if(!copy || JSON.parse(copy.data).ownership!=='owned' || (draft?.revision||0)!==revision ||
        (edit?.revision||0)!==cardRevision || draft && !['verified','draft'].includes(draft.status) ||
        await read('SELECT 1 FROM storefront_copy_locks WHERE copy_id=?',cardId))
      throw fail('This copy, reservation or draft changed. Refresh before continuing.')
    if(kind==='teamlot'){
      if(!team)throw fail('Confirm the team in the card details before choosing Team Lots.')
      if(excludedCopy(JSON.parse(copy.data)))throw fail('This copy is no longer available.')
      const result=await placeInTeamLot(tx,{cardId,copy,team,priceCents:decisionPrice(kind,price??1),title:checkedTitle(title),decisionRevision})
      await tx.commit()
      return result
    }
    if(kind==='site'&&checkPhotos)await checkPhotos(tx)
    const result=await writeDecision(tx,cardId,kind,price,decisionRevision,title)
    if(draft) await tx.execute(query(`UPDATE marketplace_listing_drafts SET status='draft',verified=NULL,
      revision=revision+1,updated_at=? WHERE card_id=? AND marketplace='ebay'`,Date.now(),cardId))
    await tx.commit()
    return result
  } catch(e){await tx.rollback();throw e} finally {tx.close()}
}

export async function checkCheckoutDecision(tx,manifest) {
  if(!(await tx.execute("SELECT 1 FROM sqlite_master WHERE name='ready_decisions'")).rows.length) return
  const result=await tx.execute(query('SELECT * FROM ready_decisions WHERE card_id IN (SELECT value FROM json_each(?))',JSON.stringify(manifest.physicalIds)))
  const hasLots=(await tx.execute("SELECT 1 FROM sqlite_master WHERE name='ready_team_lots'")).rows.length
  if(hasLots&&(await tx.execute(query('SELECT 1 FROM ready_team_lots WHERE card_id IN (SELECT value FROM json_each(?)) LIMIT 1',JSON.stringify(manifest.lines.map(line=>line.id))))).rows.length)throw fail('This card is in Team Lots. Refresh your cart.')
  for(const row of result.rows) {
    const line=manifest.lines.find(l=>l.id===row.card_id)
    if(row.kind!=='site'||!line||line.cents!==row.price_cents)
      throw fail('Availability or price changed. Refresh your cart.')
  }
}

export function excludedCopy(facts) {
  return isPersonalCollection(facts) || facts.forSale===false ||
    [facts.listingType,facts.listing_type,facts.disposition,facts.sellingDisposition,facts.selling_disposition]
      .some(x=>/^(hold|not[ _-]?for[ _-]?sale|bundle|sold|gifted|reserved)$/i.test(x))
}

// Use the same authorized public projection for the catalog, images and Active.
// Never export scanner IDs, prices paid, notes, archive paths or private scans.
export async function readyProducts(db,choices,id) {
  const ids=[...choices.values()].filter(r=>['site','both'].includes(r.kind)&&(!id||id===r.card_id)).map(r=>r.card_id)
  if(!ids.length) return []
  const result=await db.execute(query(`SELECT c.data,e.data AS edits,l.status AS lock_status,d.status,
      json_extract(d.result,'$.itemId') AS item_id
    FROM inventory_lookup_copies c
    LEFT JOIN storefront_card_edits e ON e.card_id=json_extract(c.data,'$.publicId')
    LEFT JOIN storefront_copy_locks l ON l.copy_id=json_extract(c.data,'$.publicId')
    LEFT JOIN marketplace_listing_drafts d ON d.card_id=json_extract(c.data,'$.publicId') AND d.marketplace='ebay'
    WHERE json_extract(c.data,'$.publicId') IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM storefront_image_reviews r WHERE r.card_id=json_extract(c.data,'$.publicId')
        AND r.status NOT IN ('done','dismissed','corrected'))`,JSON.stringify(ids)))
  return result.rows.flatMap(row=>{
    const copy=JSON.parse(row.data),cardId=copy.publicId
    const choice=choices.get(cardId),both=choice.kind==='both'
    const facts={...copy,...JSON.parse(row.edits||'{}')}
    if(copy.ownership!=='owned' || excludedCopy(facts) || !copy.images?.front || !copy.images?.back ||
      ['sold','gifted','traded','removed'].includes(copy.marketplaceStatus)) return []
    if(both ? row.lock_status!=='marketplace' || row.status!=='published' || !/^\d+$/.test(row.item_id)
      : row.lock_status && row.lock_status!=='held' || ['publishing','uncertain','published'].includes(row.status)) return []
    const image=side=>'/api/card-images/'+cardId+'/'+side+'?v='+choice.revision
    return [{...publicMetadata(facts),...readyFacts(facts),id:cardId,listingId:cardId,year:facts.year||facts.season,
      title:choice.title,priceCents:choice.price_cents,readySingle:true,front:image('front'),back:image('back'),
      ...(both?{ebayItem:String(row.item_id)}:{})}]
  })
}

export function mergeActive(seller,products) {
  const dual=new Map(products.filter(p=>p.ebayItem).map(p=>[p.ebayItem,p]))
  const listings=seller.listings.map(item=>({...item,location:dual.has(item.id)?'eBay + eetee.cards':'eBay'}))
  const singles=products.filter(p=>!p.ebayItem).map(p=>({
    id:p.id,title:p.title||readyTitle(p),photo:p.front,price:p.priceCents/100,currency:'USD',format:'Buy It Now',location:'eetee.cards',
  }))
  return {...seller,listings:[...singles,...listings]}
}
