import {randomUUID} from 'node:crypto'
import {destination,termsError} from './readyTerms.mjs'
import {validCardId} from './cardEditorInput.mjs'
import {capacityProblem,feeProblem,unverifiedFees} from './readyPublication.mjs'
import {titleKey} from './listingDuplicates.mjs'

const sql=(db,sql,...args)=>db.execute({sql,args})
const fail=message=>Object.assign(Error(message),{status:409})
export const jobsSchema=`CREATE TABLE IF NOT EXISTS ready_publications(
 card_id TEXT PRIMARY KEY, job TEXT UNIQUE, batch TEXT, title_key TEXT, payload TEXT,
 state TEXT, message TEXT, matches TEXT, updated INTEGER, reserved INTEGER)`
export async function enqueue(db,body){
 const items=body?.items
 if(body?.confirmed!==true||!Array.isArray(items)||!items.length||items.length>200)throw fail('Confirm up to 200 listings.')
 await db.execute(jobsSchema)
 const batch=randomUUID()
 const rows=items.map(item=>{
  if(!validCardId(item?.id)||!item.terms||!['fixed','auction'].includes(item.terms.format)||
    !['ebay','both','auction'].includes(destination(item.terms))||termsError(item.terms)||
    typeof item.terms.title!=='string'||!Array.isArray(item.acknowledged)||
    item.acknowledged.some(id=>typeof id!=='string'||!/^\d{8,20}$/.test(id))||
    ['front','back'].some(k=>!/^[a-f0-9]{64}$/.test(item.photoHashes?.[k])))throw fail('Review the current title, price and photos for each selected listing.')
  return {sql:`INSERT INTO ready_publications VALUES(?,?,?,?,?,'queued','',NULL,?,NULL)
    ON CONFLICT(card_id) DO UPDATE SET job=excluded.job,batch=excluded.batch,title_key=excluded.title_key,
    payload=excluded.payload,state='queued',message='',matches=NULL,updated=excluded.updated,reserved=NULL
    WHERE state IN ('review','duplicate')`,
    args:[item.id,randomUUID(),batch,titleKey(item.terms.title),JSON.stringify(item),Date.now()]}
 })
 const saved=await db.batch(rows,'write')
 return {batch,accepted:items.filter((_,i)=>saved[i].rowsAffected).map(i=>i.id)}
}
export async function publicationStates(db,tables){
 if(!tables.has('ready_publications'))return []
 return (await db.execute("SELECT * FROM ready_publications WHERE state!='done'")).rows.map(row=>{
  const input=JSON.parse(row.payload)
  return {id:row.card_id,job:row.job,batchId:input.batchId,title:input.terms.title,state:row.state,
   message:row.message,matches:JSON.parse(row.matches||'[]'),terms:input.terms}
 })
}
export async function returnToReady(db,{id,job}){
 const changed=await sql(db,"UPDATE ready_publications SET state='review',message='' WHERE card_id=? AND job=? AND state='fee'",id,job)
 if(!changed.rowsAffected)throw fail('The publication status changed. Refresh Flagged.')
 return {id}
}

// Executed inside the same transaction as the physical copy lock.
// Account snapshots can predate other workers and recently posted listings.
export async function reserveCapacity(tx,job,account,data,report){
 const quote=feeProblem(report)
 const rows=await sql(tx,`SELECT payload FROM ready_publications WHERE reserved IS NOT NULL
   AND (state='running' OR reserved>=?)`,account.at-120000)
 const reserved={count:0,cents:0,fixed:0,auction:0}
 for(const row of rows.rows){
  const {terms}=JSON.parse(row.payload)
  reserved.count++;reserved[terms.format]++
  reserved.cents+=Math.round(100*Number(terms.format==='fixed'?terms.bin:terms.bid))
 }
 const problem=quote||capacityProblem(account,data,reserved)
 if(problem)throw Object.assign(fail(problem),{fee:!!quote&&quote!==unverifiedFees||problem.startsWith('No confirmed')})
 if(!(await sql(tx,"UPDATE ready_publications SET reserved=? WHERE job=? AND state='running' AND reserved IS NULL",Date.now(),job)).rowsAffected)
  throw fail('This job was already processed.')
}

export async function checkRecentReceipts(db,input,acknowledged){
   // A just-published item may not yet appear in GetMyeBaySelling.
   // Bridge that gap with confirmed receipts for the same normalized title.
   const recent=await sql(db,`SELECT matches FROM ready_publications
     WHERE title_key=? AND state IN ('done','receipt') AND updated>=?`,titleKey(input.terms.title),Date.now()-300000)
   const pending=recent.rows.flatMap(r=>JSON.parse(r.matches||'[]')).filter(m=>!acknowledged.includes(m.id))
   if(pending.length)throw Object.assign(fail('Confirm this is a separate copy of the listing just published.'),{duplicates:pending})
}

export async function runJobs(db,batch,processOne,{limit=40,until=Date.now()+200000}={}){
 const summary=[]
 for(let i=0;i<limit&&Date.now()<until;i++){
  const row=(await sql(db,`UPDATE ready_publications SET state='running',updated=? WHERE job=(
    SELECT a.job FROM ready_publications a WHERE a.state='queued' AND (? IS NULL OR batch=?)
    AND NOT EXISTS (SELECT 1 FROM ready_publications b WHERE a.title_key=b.title_key AND b.state='running')
    ORDER BY a.updated,a.rowid LIMIT 1) RETURNING *`,Date.now(),batch,batch)).rows[0]
  if(!row)break
  const input=JSON.parse(row.payload)
  let state='done',message='',matches=[]
  try{
   const result=await processOne(input,row.job)
   if(result?.status!=='published')throw Error('No publication receipt. Check status before retrying.')
   if(result.itemId)matches=[{id:String(result.itemId),title:input.terms.title}]
   message=feeProblem(result.feeReport)
   if(message)state='receipt'
  }catch(error){
   matches=error.duplicates||[]
   state=error.fee?'fee':error.uncertain?'uncertain':matches.length&&!matches.some(m=>m.sameCopy)?'duplicate':'review'
   message=error.status||error.review?error.message:'Could not complete eBay checks. Refresh to check the saved draft.'
  }
  await sql(db,`UPDATE ready_publications SET state=?,message=?,matches=?,updated=?
    WHERE job=? AND state='running'`,state,message,JSON.stringify(matches),Date.now(),row.job)
  summary.push({id:row.card_id,title:input.terms.title,state,message,matches})
 }
 return {summary,more:!!(await sql(db,"SELECT 1 FROM ready_publications WHERE state='queued' AND batch=? LIMIT 1",batch)).rows.length}
}

// Recover only work never started. A timeout during AddItem is ambiguous.
// Leave those copy locks intact until the marketplace result is reconciled.
export async function recoverJobs(db){
 if(!(await db.execute("SELECT 1 FROM sqlite_master WHERE name='ready_publications'")).rows.length)return false
 await sql(db,`UPDATE ready_publications SET state=CASE WHEN reserved IS NULL THEN 'review' ELSE 'uncertain' END,
   message=CASE WHEN reserved IS NULL THEN 'Interrupted before submission. Review again.'
     ELSE 'Publication interrupted. Reconcile with eBay before retrying.' END
   WHERE state='running' AND updated<?`,Date.now()-600000)
 return !!(await db.execute("SELECT 1 FROM ready_publications WHERE state='queued' LIMIT 1")).rows.length
}
