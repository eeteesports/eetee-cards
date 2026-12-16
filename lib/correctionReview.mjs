import {createHash} from 'node:crypto'
import {validCardId} from './cardEditorInput.mjs'

const revision = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const changed = () => Object.assign(Error('This check changed. Refresh and review it again.'),{status:409})
const copyRevision = row => revision(row.card_id,row.marketplace,String(row.item_id),row.state,row.note)
const separateCopy = row => row?.state==='review' && row.marketplace==='ebay' &&
 /^\d{8,20}$/.test(row.item_id) && /\b(second|another|different|separate) physical copy\b/i.test(row.note)

// Keep the original marketplace evidence. An exception applies only to this
// check, never to an active, scheduled or sold record, even for the same item.
export async function readCopyEvidence(db,cardId) {
 const tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('marketplace_copy_evidence','confirmed_separate_copies')")).rows.map(r=>r.name))
 const current=new Map(),confirmed=new Set()
 if(!tables.has('marketplace_copy_evidence'))return {current,confirmed}
 const join=tables.has('confirmed_separate_copies')
 const result=await db.execute({
  sql:`SELECT e.*, ${join?'c.evidence_revision':'NULL'} AS confirmed_revision
       FROM marketplace_copy_evidence e
       ${join?'LEFT JOIN confirmed_separate_copies c ON c.card_id=e.card_id AND c.marketplace=e.marketplace AND c.item_id=e.item_id':''}
       WHERE e.marketplace='ebay' ${cardId?'AND e.card_id=?':''}`,
  args:cardId?[cardId]:[]
 })
 for(const row of result.rows) {
  if(separateCopy(row) && row.confirmed_revision===copyRevision(row)) {
   if(cardId)confirmed.add(String(row.item_id))
   continue
  }
  if(!current.has(row.card_id)||row.state!=='review')current.set(row.card_id,row)
 }
 return {current,confirmed}
}

export function copyCheck(row) {
 return {
  key:'listing:'+row.card_id+':'+row.item_id,cardId:row.card_id,side:'front',label:'Check physical copy',detail:row.note,
  href:'https://www.ebay.com/itm/'+row.item_id,hrefLabel:'View existing eBay listing',
  ...(separateCopy(row)?{action:'separate-copy',revision:copyRevision(row)}:{})
 }
}

// Resolve only an isolated crop failure. Carry the requested note even if the
// selected side differs from the side described in the note.
export async function pendingTasks(db) {
 const hasImages=(await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='storefront_image_current'")).rows.length
 const rows=(await db.execute(`SELECT t.* ${hasImages?`,
  (SELECT revision_id FROM storefront_image_current WHERE image_key=t.card_id||':front') AS front,
  (SELECT revision_id FROM storefront_image_current WHERE image_key=t.card_id||':back') AS back`:''}
  FROM owner_card_tasks t WHERE status='needs_review' ORDER BY updated_at DESC`)).rows
 return rows.map(row=>{
  const input=JSON.parse(row.data),result=JSON.parse(row.result)
  const crop=input.issues?.length===1 && input.issues[0]==='crop' &&
   result.message==='No confident whole-card boundary on a black background. Manual crop review is needed.'
  return {
   key:'task:'+row.id,cardId:row.card_id,side:input.side,label:input.player||'Fix request',
   detail:result.message,request:input.note,href:'/admin/card-tasks',
   ...(crop?{action:'crop-reviewed',revision:revision(row.id,row.card_id,row.updated_at,row.source_revision,row.data,row.result,row.front,row.back)}:{})
  }
 })
}

export async function resolveCorrection(db,{action,key,cardId,revision:expected,confirmed}) {
 if(!validCardId(cardId)||typeof key!=='string'||typeof expected!=='string'||confirmed!==true||
    !['separate-copy','crop-reviewed'].includes(action)) {
  throw Object.assign(Error('Confirm the specific check before saving.'),{status:400})
 }
 const tx=await db.transaction('write')
 try {
  const now=Date.now()
  if(action==='crop-reviewed') {
   const check=(await pendingTasks(tx)).find(t=>t.key===key&&t.cardId===cardId)
   if(check?.action!==action||check.revision!==expected)throw changed()
   const update=await tx.execute({
    sql:`UPDATE owner_card_tasks SET status='completed',updated_at=?,
      result=json_set(result,'$.previousMessage',json_extract(result,'$.message'),
       '$.message','Manual crop review complete. All card edges are visible.',
       '$.resolution','crop-reviewed','$.reviewRevision',?)
      WHERE id=? AND card_id=? AND status='needs_review'`,
    args:[now,expected,key.slice('task:'.length),cardId]
   })
   if(update.rowsAffected!==1)throw changed()
  } else {
   const row=(await readCopyEvidence(tx,cardId)).current.get(cardId)
   if(!separateCopy(row)||copyCheck(row).key!==key||copyRevision(row)!==expected)throw changed()
   await tx.execute(`CREATE TABLE IF NOT EXISTS confirmed_separate_copies (
    card_id TEXT NOT NULL, marketplace TEXT NOT NULL, item_id TEXT NOT NULL,
    evidence_revision TEXT NOT NULL, note TEXT NOT NULL, confirmed_at INTEGER NOT NULL,
    PRIMARY KEY(card_id,marketplace,item_id))`)
   await tx.execute({
    sql:`INSERT INTO confirmed_separate_copies(card_id,marketplace,item_id,evidence_revision,note,confirmed_at)
     VALUES(?,?,?,?,?,?) ON CONFLICT(card_id,marketplace,item_id) DO UPDATE SET
      evidence_revision=excluded.evidence_revision,note=excluded.note,confirmed_at=excluded.confirmed_at`,
    args:[cardId,row.marketplace,String(row.item_id),expected,row.note,now]
   })
  }
  await tx.commit()
  return {cardId,key,action}
 }catch(error){
  await tx.rollback()
  throw error
 }finally{tx.close()}
}
