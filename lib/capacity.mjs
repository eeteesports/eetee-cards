// One durable change marker shared by the Mac sync, server instances and owner UI.
// No TTL or cache is used for decisions, reservations, prices or listing writes.
export const monitoredTables = [
 'inventory_lookup_copies','storefront_image_current','storefront_copy_locks',
 'marketplace_listing_drafts','storefront_card_edits','capture_review_copies',
 'capture_recognition_jobs','ready_decisions'
]
export const schema = [
 "CREATE TABLE IF NOT EXISTS eetee_activity (id INTEGER PRIMARY KEY CHECK(id=1), inventory INTEGER NOT NULL DEFAULT 0, images INTEGER NOT NULL DEFAULT 0, screened INTEGER NOT NULL DEFAULT -1, last_pass INTEGER NOT NULL DEFAULT 0, release TEXT NOT NULL DEFAULT '')",
 'INSERT OR IGNORE INTO eetee_activity(id) VALUES(1)',
 'CREATE TABLE IF NOT EXISTS eetee_health (id INTEGER PRIMARY KEY CHECK(id=1), measured INTEGER NOT NULL, report TEXT NOT NULL)',
 'CREATE INDEX IF NOT EXISTS eetee_lookup_copy ON inventory_lookup_copies(copy_id)',
 'CREATE INDEX IF NOT EXISTS eetee_completed ON owner_card_tasks(status,updated_at DESC,id)',
 'CREATE INDEX IF NOT EXISTS eetee_screen_card ON owner_image_screenings(card_id,side,result)',
 "CREATE INDEX IF NOT EXISTS eetee_open_evidence ON inventory_intake_evidence(copy_id) WHERE json_extract(data,'$.finishConfirmed')=0 OR json_array_length(data,'$.questions')>0",
 ...monitoredTables.flatMap(table=>['INSERT','UPDATE','DELETE'].map(event=>{
  const imageChange=table==='storefront_image_current' ? '1' : table!=='inventory_lookup_copies' ? '0' :
   event!=='UPDATE' ? '1' : "(json_extract(OLD.data,'$.images') IS NOT json_extract(NEW.data,'$.images') OR json_extract(OLD.data,'$.publicId') IS NOT json_extract(NEW.data,'$.publicId'))"
  return `CREATE TRIGGER IF NOT EXISTS eetee_track_${table}_${event} AFTER ${event} ON ${table}
   BEGIN UPDATE eetee_activity SET inventory=inventory+1, images=images+${imageChange} WHERE id=1; END`
 }))
]
export async function activity(db) {
 try { return (await db.execute('SELECT * FROM eetee_activity WHERE id=1')).rows[0] }
 catch(e){if(/no such table: eetee_activity/.test(e.message))return null;throw e}
}
export async function screenChanges(db,scan,now=Date.now(),release=process.env.VERCEL_GIT_COMMIT_SHA||'local'){
 const state=await activity(db)
 if(state && state.images===state.screened && state.release===release && now>=state.last_pass && now-state.last_pass<6*3600000)
  return {results:[],more:false,unchanged:true}
 const pass=await scan()
 // A partial pass, an exception or a concurrent edit must leave work pending.
 if(state && !pass.more)await db.execute({sql:'UPDATE eetee_activity SET screened=?,last_pass=?,release=? WHERE id=1 AND images=?',args:[state.images,now,release,state.images]})
 return pass
}
export async function latestTask(db){
 const {rows}=await db.execute("SELECT id,updated_at FROM owner_card_tasks WHERE status='completed' ORDER BY updated_at DESC,id LIMIT 1")
 return rows[0]||null
}
