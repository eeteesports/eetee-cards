import {createClient} from '@libsql/client'
import {schema,monitoredTables,activity} from '../lib/capacity.mjs'
const url=process.env.TURSO_DATABASE_URL
if(new URL(url).hostname!=='eeteecards-eeteecards.aws-us-east-1.turso.io')throw Error('Unexpected database')
const db=createClient({url,authToken:process.env.TURSO_AUTH_TOKEN})
try {
 const names=new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(x=>x.name))
 for(const table of monitoredTables)if(!names.has(table))throw Error('Missing '+table)
 if(process.argv.includes('--install'))await db.batch(schema,'write')
 console.log(await activity(db),(await db.execute("SELECT COUNT(*) AS triggers FROM sqlite_master WHERE type='trigger' AND name LIKE 'eetee_track_%'")).rows)
 for(const sql of ["SELECT id,updated_at FROM owner_card_tasks WHERE status='completed' ORDER BY updated_at DESC,id LIMIT 1","SELECT copy_id,data FROM inventory_lookup_copies WHERE copy_id IN (SELECT value FROM json_each('[]')) OR json_extract(data,'$.publicId') IN (SELECT value FROM json_each('[]'))"]){
  console.log((await db.execute('EXPLAIN QUERY PLAN '+sql)).rows.map(r=>r.detail))
 }
}finally{db.close()}
