import {getServerSession} from 'next-auth'
import {redirect} from 'next/navigation'
import {authOptions} from '@/lib/auth'
import {getTurso} from '@/lib/db'
import styles from './health.module.css'
export const dynamic='force-dynamic'
export const metadata={title:'System Health · eetee',robots:{index:false,follow:false}}
const fmt=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2})
const stamp=value=>value?new Date(value).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET':'No reading'
const old=t=>!t||Date.now()-t>36*3600000
function Meter({label,value,cap,unit='',risk=false}){
 const amount=n=>unit==='$'?'$'+fmt(n):fmt(n)+unit
 return <div className={styles.meter}><div><span>{label}</span><strong>{value==null?'Unavailable':amount(value)+' / '+amount(cap)}</strong></div>
 {value!=null&&<progress aria-label={label} data-watch={risk||value>=.75*cap} value={Math.min(cap,value)} max={cap}/>}</div>
}
function AsOf({time}){return <small>{old(time)?'Check provider · ':''}{stamp(time)}</small>}
export default async function Health(){
 if(!await getServerSession(authOptions))redirect('/login?callbackUrl=/admin/health')
 let report={},sync,activity,measured,online=false
 try{
  const db=getTurso()
  const [snapshot,scanner,screen]=await db.batch(['SELECT measured,report FROM eetee_health WHERE id=1','SELECT MAX(synced_at) AS last FROM inventory_lookup_sync','SELECT images,screened,last_pass FROM eetee_activity WHERE id=1'],'read')
  measured=snapshot.rows[0]?.measured
  report=JSON.parse(snapshot.rows[0]?.report||'{}')
  sync=scanner.rows[0]?.last;activity=screen.rows[0];online=true
 }catch{ /* Keep the provider links accessible during a database incident. */ }
 const d=new Date(),remaining=Math.max(0,500-report.readsM)
 const days=(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-d.getTime())/86400000
 const pace=remaining/days,watch=report.readDayM>pace
 return <main className={styles.board}>
  <header><div><small>OPERATIONS &nbsp; / &nbsp; OWNER ONLY</small><h1>System Health</h1></div><a href="/admin/health">Refresh</a></header>
  <div className={styles.live}><strong>{online?'Database connected':'Live check unavailable'}</strong>
  <span>Nightly inventory sync · {stamp(sync)} {sync&&Date.now()-Date.parse(sync)>36*3600000?' · Check scanner':''}</span>
  <span>{!activity?'Screening unavailable':activity.images!==activity.screened?'Image check pending':'Last full image check · '+stamp(activity.last_pass)}</span></div>
  <p>Connection and sync are checked on load. Usage figures show the latest saved readings.</p>
  <div className={styles.grid}>
   <section><h2>Turso · Free</h2><AsOf time={report.tursoAt}/>
    <Meter label="Rows read" value={report.readsM} cap={500} unit="M" risk={watch}/>
    <Meter label="Rows written" value={report.writesK} cap={10000} unit="K"/>
    <Meter label="Storage" value={report.storageGB} cap={5} unit=" GB"/>
    {!old(report.tursoAt)&&new Date(report.tursoAt).toISOString().slice(0,7)===d.toISOString().slice(0,7)&&<p>Budget to month end · {fmt(pace)}M reads/day. {report.readDayM!=null&&'Last complete UTC day · '+fmt(report.readDayM)+'M.'} {watch&&'Above pace. Check top queries.'}</p>}
    <a href="https://app.turso.tech/eeteecards/analytics">View queries ↗</a>
   </section>
   <section><h2>Vercel · Pro team</h2><AsOf time={report.vercelAt}/>
    <Meter label="Included credit" value={report.creditUSD} cap={20} unit="$"/>
    <Meter label="CDN requests" value={report.requestsK} cap={1000} unit="K"/>
    <Meter label="Delivery" value={report.deliveryGB} cap={1000} unit=" GB"/>
    <p>{report.extraUSD!=null&&'Extra spend · $'+fmt(report.extraUSD)+'. '}First alert at $5 extra. {report.resetAt&&'Cycle resets '+stamp(report.resetAt)+'.'}</p>
    {report.buildUSD!=null&&report.deploymentUSD!=null&&<p>Builds ${fmt(report.buildUSD)} · Deployment storage ${fmt(report.deploymentUSD)}</p>}
    <a href="https://vercel.com/eetee-cards/~/usage">View costs ↗</a>
   </section>
   <section><h2>Mac mini</h2><AsOf time={measured}/><strong className={styles.big}>{report.diskGB==null?'Unknown':fmt(report.diskGB)+' GB free'}</strong><p>{report.diskGB<25?'Below the 25 GB working target. Protect scan originals before cleanup.':'Target · 25 GB free'}</p></section>
   <section><h2>Photo storage</h2><small>iCloud · {stamp(report.cloudAt)}</small><p>{report.cloudFreeGB!=null?'About '+fmt(report.cloudFreeGB)+' GB free on the shared plan.':'No iCloud reading.'}</p><small>Private Vercel Blob · {stamp(report.vercelAt)}</small><p>{report.blobGB!=null?fmt(report.blobGB)+' GB metered for capture originals.':'No Blob reading.'}</p></section>
  </div>
 </main>
}
