// Identify an owner question once. Ready, its badge, Flags and the write path
// all use this rule. Price and channel selection never create an identity flag.
const missing=value=>!String(value??'').trim() || /^(?:unknown|unidentified card|uncertain|\?)$/i.test(String(value).trim())
export function readyChecks(card, data, {suggested=false,small=[],review,questions=[]}={}) {
  const fields=['player','year','brand','set','number','sport'].filter(k=>missing(card[k]))
  if(suggested || /^(?:unknown|uncertain|\?)$/i.test(card.parallel||'') ||
      (review?.identity?.finish==='uncertain' && !review.resolution && !card.finishEdited)) fields.push('parallel')
  if(card.graded===true) {
    if(missing(card.grader)) fields.push('grader')
    if(missing(card.grade)) fields.push('grade')
  }
  for(const key of questions) if(!fields.includes(key))fields.push(key)
  const old=Number(String(card.year).slice(0,4))<2020
  const descriptors=data?.conditionDescriptors || []
  const condition=card.graded===true
    ? data?.conditionId!=='2750' || descriptors.filter(d=>d.value).length<2
    : old && (data?.conditionId!=='4000'||!descriptors.some(d=>d.value))
  return {fields,small,condition,required:!!(fields.length||small.length||condition)}
}

export async function openReviews(db) {
  const tables=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r=>r.name))
  const [photos,tasks,small,current,approvals,evidence]=await Promise.all([
    tables.has('storefront_image_reviews') ? db.execute("SELECT card_id,side,status,issues FROM storefront_image_reviews WHERE status NOT IN ('done','dismissed','corrected')") : {rows:[]},
    tables.has('owner_card_tasks') ? db.execute("SELECT DISTINCT card_id FROM owner_card_tasks WHERE status='needs_review'") : {rows:[]},
    tables.has('capture_prepared_photos') ? db.execute('SELECT session_id,card_id,side FROM capture_prepared_photos WHERE max(width,height)<500') : {rows:[]},
    tables.has('storefront_image_current') ? db.execute('SELECT image_key,revision_id FROM storefront_image_current') : {rows:[]},
    tables.has('queue_photo_approvals') ? db.execute('SELECT card_id,side,version,hash FROM queue_photo_approvals') : {rows:[]},
    tables.has('inventory_intake_evidence') ? db.execute(`SELECT copy_id,stamp,json_extract(data,'$.finishConfirmed') AS confirmed,
      json_extract(data,'$.questions') AS questions FROM inventory_intake_evidence
      WHERE json_extract(data,'$.finishConfirmed')=0 OR json_array_length(data,'$.questions')>0`) : {rows:[]},
  ])
  return {
    evidence:new Map(evidence.rows.map(r=>[r.copy_id,r])),
    blocked:new Set([...photos.rows,...tasks.rows].map(r=>r.card_id)),
    versions:new Map(current.rows.map(r=>[r.image_key,r.revision_id])),
    approvals:new Map(approvals.rows.map(r=>[r.card_id+':'+r.side,r])),
    photos:photos.rows,small:small.rows,corrected:new Set(current.rows.map(r=>r.image_key)),
  }
}

export function missingScans(id,review,smallCatalog,scans,open) {
  const sides=smallCatalog[id] || open.small.filter(r=>r.session_id===review?.sessionId && r.card_id===review?.captureId).map(r=>r.side)
  return sides.filter(side=>!scans.has(id+':'+side) && !open.corrected.has(id+':'+side))
}

// Only questions about the same source photos and identification are current.
// A recorded answer (including an explicitly blank base finish) supersedes a suggestion.
export function intakeQuestions(copy,edits,open) {
  const record=open.evidence.get(copy?.id || copy?.copyId)
  if(!record || record.stamp!==JSON.stringify([copy.player,copy.season,copy.brand,copy.set,copy.number,copy.parallel,copy.serial,copy.images])) return []
  const fields=new Set()
  if(record.confirmed===0) fields.add('parallel')
  const keys={manufacturer:'brand',season:'year',card_number:'number',card_name:'family',team:'teams'}
  for(const q of JSON.parse(record.questions||'[]')){
    const field=keys[q.field]||q.field
    if(['player','year','brand','set','number','family','teams','parallel','serial','rookie','autograph','memorabilia','grader','grade','sport','league','condition'].includes(field))fields.add(field)
  }
  return [...fields].filter(k=>!Object.hasOwn(edits||{},k))
}
