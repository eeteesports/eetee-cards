import {isFrozenFractor,checkedFrozenFacts} from './frozenFractor.mjs'
import {createHash, randomUUID} from 'node:crypto'
import {initializeCardEdits} from './cardEdits.mjs'
import {intakeReceiptSchema} from './captureIntake.mjs'
import {cardFacts, flagQuestions, flagValues, labels, validateAnswers, isBase} from './flagFields.mjs'
import {isPersonalCollection} from './collectionScope.mjs'

const hash = s => createHash('sha256').update(s).digest('hex')
const query = (sql,...args) => ({sql,args})
const fail = (message,status=409) => Object.assign(Error(message),{status})
const changed = () => fail('This card changed. Refresh and check the current details before saving.')
const tablesFor = async db => new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
const admitted = r => ['imported','linked_existing'].includes(r?.status)

export async function flagCopies(db, ids) {
  const copies=new Map()
  if (!ids.length) return copies
  const rows=await db.execute(query('SELECT source_id,copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each(?))',JSON.stringify(ids)))
  for (const row of rows.rows) {
    const copy=JSON.parse(row.data)
    copies.set(row.copy_id,copies.has(row.copy_id)?null:{source:row.source_id,copy})
  }
  return copies
}

function capturePair(session,review,copyId,receipts) {
  const receipt=receipts.find(r=>r.session_id===session.id && r.copy_id===copyId)
  const captureId=review.captureId || receipt?.card_id
  const pair=session.cards.find(c=>captureId ? c.id===captureId :
    (review.front && review.back && c.front===review.front && c.back===review.back) || copyId.endsWith('-'+c.id))
  if(!pair || (review.front && review.front!==pair.front) || (review.back && review.back!==pair.back)) return null
  return pair
}

export function flagItem(session, review, row, edits, receipts) {
  const {copyId} = review
  const copy=row?.copy
  const cardId=copy?.publicId || hash(copyId).slice(0,16)
  const edit=edits.get(cardId)
  const pair=capturePair(session,review,copyId,receipts)
  const base={
    batchId:session.id,batch:session.name,copyId,cardId,captureId:pair?.id || review.captureId,
    player:review.player,number:review.number,issue:review.issue,
    front:pair?.front||review.front,back:pair?.back||review.back,
  }
  // A metadata decision must never approve another physical copy or replace a
  // missing side. Keep these records visible with their original evidence.
  if (review.hasInventory===false || !copy || !copy.publicId || !pair ||
      !copy.images?.front || !copy.images?.back || !['owned','pending'].includes(copy.ownership) ||
      /existing physical copy|repeated photo|duplicate|could not finish/i.test(review.issue))
    return {...base,unavailable:true,hasInventory:!!copy && review.hasInventory!==false}
  const values=flagValues(review,copy,edit?.data)
  const questions=flagQuestions(review,values)
  return {...base,source:row.source,player:values.player,number:values.number,values,questions,
    evidence:questions.photo ? review.identity?.observedIssue : '',
    sides:questions.pair?[review.identity?.frontPlayer,review.identity?.backPlayer]:null,
    revision:hash(JSON.stringify([review,row.source,copy,edit?.revision||0,pair]))}
}

function resolveFacts(item,body) {
  if (!body.values || typeof body.values!=='object' || Array.isArray(body.values) ||
      Object.keys(body.values).some(key=>!Object.hasOwn(labels,key))) throw fail('Invalid card fields.',400)
  const values={...item.values}
  for(const [key,input] of Object.entries(body.values)){
    if(typeof input!=='string') throw fail('Invalid '+labels[key]+'.',400)
    values[key]=input.trim()
  }
  values.number=values.number.replace(/^#\s*/,'')
  const fields=new Set(item.questions.fields)
  for(const key of fields) if(!Object.hasOwn(body.values,key)) throw fail('Review '+labels[key]+'.',400)
  if(isFrozenFractor(values.parallel)){
    const frozen=checkedFrozenFacts(values.serial,values.printRun)
    values.serial=frozen.serial
    values.printRun=String(frozen.printRun)
    fields.add('serial');fields.add('printRun')
  }
  const changes=Object.keys(values).filter(k=>values[k]!==item.values[k])
  for(const key of changes)fields.add(key)
  if(changes.some(key=>['brand','set','sport','year'].includes(key))) fields.add('parallel')
  if(values.graded==='yes'){fields.add('grader');fields.add('grade')}
  if(item.values.graded==='yes' && values.graded==='no'){
    values.grader=values.grade=''
    fields.add('grader');fields.add('grade')
  }
  if(fields.has('parallel') && !values.parallel) throw fail('Choose a parallel or Base.',400)
  if(fields.has('parallel') && !isBase(values.parallel) && /^(unknown|uncertain|unsure|n\/a|\?)$/i.test(values.parallel)) throw fail('Confirm the finish before saving.',400)
  validateAnswers(values,{...item.questions,issue:item.issue},body.checks)
  return {facts:cardFacts(values,fields),values,changed:changes.length>0}
}

function resolvedReview(review, copy, facts, values, changed, time) {
  const identity={...review.identity,issue:null,pair:true}
  const aliases={year:'season',autograph:'autographed',memorabilia:'relic'}
  for(const [k,value] of Object.entries(facts)) {
    if(k==='teams') identity.team=value.join(' / ')
    else identity[aliases[k]||k]=value
  }
  if ('parallel' in facts) identity.finish=facts.parallel?'parallel':'base'
  const held=isPersonalCollection(copy) || ['Hold','Not for Sale'].includes(copy.listingType) ||
    ['Hold','Not for Sale'].includes(review.disposition)
  const stale=changed && (review.pricing || review.value!=null || review.ask!=null)
  const disposition=held?'Hold':copy.listingType==='Bundle'||review.disposition==='Bundle'?'Bundle':
    copy.listingType==='Single'?'Single':!stale && Number.isFinite(review.value)?(review.value<=2?'Bundle':'Single'):'Pricing research'
  return {...review,identity,player:values.player,number:values.number,issue:null,disposition,
    ...('parallel' in facts?{parallel:facts.parallel}:{}),
    ...(stale?{value:null,ask:null,pricing:null,basis:null}:{}),
    resolution:{source:'owner',at:time,issue:review.issue,fields:Object.keys(facts),originalIdentity:review.identity,
      ...(stale?{previousEstimate:{pricing:review.pricing,value:review.value,ask:review.ask}}:{})}}
}

// Read the authoritative row inside the same transaction as the edit, review
// transition and receipt. Older reviewed copies take precedence, exactly as
// they do in captureReviews. Never trust a client-supplied sale/ownership state.
export async function saveFlag(db,body) {
  const copyId=body?.copyId
  if (typeof copyId!=='string'||!copyId||copyId.length>220||typeof body.revision!=='string') throw fail('Invalid card review.',400)
  const tables=await tablesFor(db)
  if (!tables.has('storefront_card_edits')||!tables.has('storefront_card_edit_history')) await initializeCardEdits(db)
  if (!tables.has('capture_intake_receipts')) await db.execute(intakeReceiptSchema)
  const tx=await db.transaction('write')
  const one=async (sql,...args)=>(await tx.execute(query(sql,...args))).rows[0]
  try {
    const old=tables.has('capture_review_copies') && await one('SELECT data FROM capture_review_copies WHERE copy_id=?',copyId)
    const raw=old || (tables.has('capture_recognition_jobs') && await one("SELECT data FROM capture_recognition_jobs WHERE copy_id=? AND status='complete'",copyId))
    if (!raw?.data) throw changed()
    const review=JSON.parse(raw.data)
    if (!review.issue || !review.sessionId) throw changed()
    const session=await one('SELECT id,status,manifest FROM capture_sessions WHERE id=?',review.sessionId)
    if (!session?.manifest || session.status==='capturing') throw changed()
    const row=(await flagCopies(tx,[copyId])).get(copyId)
    if (!row?.copy.publicId || row.copy.id && row.copy.id!==copyId) throw changed()
    const {copy,source}=row, cardId=copy.publicId
    const previous=await one('SELECT data,revision FROM storefront_card_edits WHERE card_id=?',cardId)
    const edit={data:previous?JSON.parse(previous.data):{},revision:Number(previous?.revision||0)}
    const receipts=(await tx.execute(query('SELECT * FROM capture_intake_receipts WHERE session_id=?',session.id))).rows
    const item=flagItem({...session,cards:JSON.parse(session.manifest)},{...review,copyId},row,new Map([[cardId,edit]]),receipts)
    if (item.unavailable || item.revision!==body.revision) throw changed()
    const receipt=receipts.find(r=>r.card_id===item.captureId)
    if (receipt && (receipt.front_id!==item.front || receipt.back_id!==item.back ||
        receipt.copy_id && receipt.copy_id!==copyId || admitted(receipt) && receipt.copy_id!==copyId)) throw changed()
    if(receipts.some(r=>r.copy_id===copyId && r.card_id!==item.captureId)) throw changed()
    if (tables.has('storefront_copy_locks') && await one('SELECT 1 FROM storefront_copy_locks WHERE copy_id=?',cardId))
      throw fail('This copy is reserved or sold. Its status was left unchanged.')
    const {facts,values,changed:hasChanges}=resolveFacts(item,body)
    const time=Math.max(Date.now(),edit.revision+1)
    const revised={...edit.data,...facts}
    const updated=resolvedReview(review,{...copy,...revised},facts,values,hasChanges,time)
    const inventory={...copy,...facts,ownership:'owned',reviewStatus:'Identified'}
    if('year' in facts) { inventory.season=facts.year; delete inventory.year }
    if('parallel' in facts) inventory.parallelSuggested=false
    if('autograph' in facts) inventory.autographed=facts.autograph
    if('memorabilia' in facts) inventory.relic=facts.memorabilia
    if(['Single','Bundle'].includes(updated.disposition) && !inventory.listingType) inventory.listingType=updated.disposition
    if(updated.resolution.previousEstimate && inventory.value===review.value) inventory.value=null
    const table=old?'capture_review_copies':'capture_recognition_jobs'
    const result=await tx.execute(query('UPDATE '+table+' SET data=? WHERE copy_id=? AND data=?',JSON.stringify(updated),copyId,raw.data))
    if (result.rowsAffected!==1) throw changed()
    await tx.execute(query('UPDATE inventory_lookup_copies SET data=? WHERE source_id=? AND copy_id=?',JSON.stringify(inventory),source,copyId))
    await tx.execute(query('INSERT INTO storefront_card_edits(card_id,data,revision) VALUES(?,?,?) ON CONFLICT(card_id) DO UPDATE SET data=excluded.data,revision=excluded.revision',cardId,JSON.stringify(revised),time))
    await tx.execute(query('INSERT INTO storefront_card_edit_history VALUES(?,?,?,?,?)',randomUUID(),cardId,
      JSON.stringify({...copy,...edit.data}),JSON.stringify({...inventory,...revised}),time))
    if(!admitted(receipt)) await tx.execute(query(`INSERT INTO capture_intake_receipts
      (session_id,card_id,front_id,back_id,status,copy_id,message,updated_at) VALUES(?,?,?,?,'imported',?,?,?)
      ON CONFLICT(session_id,card_id) DO UPDATE SET status='imported',copy_id=excluded.copy_id,
        message=excluded.message,updated_at=excluded.updated_at`,
      session.id,item.captureId,item.front,item.back,copyId,'Owner reviewed flagged card.',time))
    await tx.commit()
    return {copyId,cardId,revision:time,disposition:updated.disposition}
  } catch(error) {
    await tx.rollback()
    throw error
  } finally { tx.close() }
}
