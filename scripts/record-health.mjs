// Run locally from a monitored Mac. Accept only aggregate meter readings, never credentials or card facts.
import {statfsSync} from 'node:fs'
import {createClient} from '@libsql/client'
const url=process.env.TURSO_DATABASE_URL
if(new URL(url).hostname!=='eeteecards-eeteecards.aws-us-east-1.turso.io')throw Error('Unexpected database')
const raw=JSON.parse(process.argv[2])
const fields=['readsM','writesK','storageGB','readDayM','creditUSD','extraUSD','requestsK','deliveryGB','blobGB','buildUSD','deploymentUSD','cloudFreeGB']
const data={}
for(const key of fields){
 if(raw[key]==null)continue
 if(typeof raw[key]!=='number'||!Number.isFinite(raw[key])||raw[key]<0)throw Error('Invalid metric '+key)
 data[key]=raw[key]
}
for(const key of ['tursoAt','vercelAt','resetAt','cloudAt']){
 if(!raw[key])continue
 const t=Date.parse(raw[key])
 if(!Number.isFinite(t)||(key!=='resetAt'&&t>Date.now()+60000))throw Error('Invalid date '+key)
 data[key]=t
}
if(data.tursoAt && (data.readsM==null||data.writesK==null||data.storageGB==null))throw Error('Missing Turso usage')
if(data.vercelAt && (data.creditUSD==null||data.extraUSD==null||data.requestsK==null||data.deliveryGB==null))throw Error('Missing Vercel usage')
const disk=statfsSync('.')
data.diskGB=Math.round(disk.bavail*disk.bsize/1e8)/10
const db=createClient({url,authToken:process.env.TURSO_AUTH_TOKEN})
try{
 const current=await db.execute('SELECT report FROM eetee_health WHERE id=1')
 const prior=JSON.parse(current.rows[0]?.report||'{}')
 for(const [time,keys] of [['tursoAt',['readsM','writesK','storageGB','readDayM']],['vercelAt',['creditUSD','extraUSD','requestsK','deliveryGB','blobGB','buildUSD','deploymentUSD','resetAt']],['cloudAt',['cloudFreeGB']]]){
  if(data[time] && !(data[time]<prior[time]))continue
  for(const k of [time,...keys])data[k]=prior[k]
 }
 const report=JSON.stringify(data)
 await db.execute({sql:'INSERT INTO eetee_health VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET measured=excluded.measured, report=excluded.report WHERE excluded.measured>eetee_health.measured',args:[Date.now(),report]})
 const result=await db.execute('SELECT report FROM eetee_health WHERE id=1')
 if(result.rows[0].report!==report)throw Error('Check saved snapshot')
 console.log('Verified health snapshot',data)
}finally{db.close()}
