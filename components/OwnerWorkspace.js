'use client'
import {useEffect,useRef,useState} from 'react'
import {useSession,signOut} from 'next-auth/react'
import {usePathname} from 'next/navigation'
import Link from 'next/link'
import styles from './OwnerWorkspace.module.css'
const workflow=[
 ['/admin/capture','▣','Capture'],
 ['/admin/processing','◷','Processing'],
 ['/admin/flagged','⚑','Flagged'],
 ['/admin/ready','✓','Ready'],
 ['/admin/active','↗','Active']
]
const management=[['/admin/sales','▤','Sales'],['/admin/inventory','▦','Inventory'],['/admin/bundles','▥','Bundles'],['/admin/analytics','◷','Analytics'],['/admin/collecting','◇','Collecting'],['/admin/buying','⌕','Buying Tools'],['/admin/health','◉','System Health']]
const modules=[...workflow,...management]
function modulePath(path){
 if(path==='/admin/scan')return '/admin/capture'
 if(['/admin/ebay','/admin/list'].includes(path))return '/admin/ready'
 if(['/admin/review','/admin/card-tasks','/admin/image-reviews','/admin/image-audit'].includes(path))return '/admin/flagged'
 return modules.find(([href])=>path===href||path.startsWith(href+'/'))?.[0]
}
function useQueueCounts(owner,pathname) {
 const [counts,setCounts]=useState({})
 useEffect(()=>{
  if(!owner) {setCounts({});return}
  let pending, timer
  const refresh=async()=>{
   if(document.hidden)return
   pending?.abort()
   const request=new AbortController()
   pending=request
   try{
    const response=await fetch('/api/admin/workflow?view=counts',{cache:'no-store',signal:request.signal})
    if(!response.ok)return
    const data=await response.json()
    if(data.counts && !request.signal.aborted) setCounts(previous=>({...data.counts,
     // Ready checks live seller inventory. Prefer its result while on that screen.
     ...(pathname==='/admin/ready' && previous.ready!=null?{ready:previous.ready}:{})}))
   }catch{} // Retain the last good values during a transient refresh error.
  }
  const update=event=>{
   if(event.detail?.counts) setCounts(previous=>({...previous,...event.detail.counts}))
   if(event.detail?.refresh!==false) {
    pending?.abort()
    clearTimeout(timer)
    timer=setTimeout(refresh,350)
   }
  }
  refresh()
  const poll=setInterval(refresh,180000)
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('eetee-workflow-updated',update)
  window.addEventListener('eetee-card-updated',update)
  return ()=>{
   clearTimeout(timer);clearInterval(poll);pending?.abort()
   document.removeEventListener('visibilitychange',refresh)
   window.removeEventListener('eetee-workflow-updated',update)
   window.removeEventListener('eetee-card-updated',update)
  }
 },[owner,pathname])
 return counts
}
export default function OwnerWorkspace({children}){
 const {status}=useSession(),pathname=usePathname(),lastResult=useRef(null)
 useEffect(()=>{
  if(status!=='authenticated')return
  const poll=async()=>{if(document.hidden)return;try{const r=await fetch('/api/admin/card-tasks',{cache:'no-store'});if(!r.ok)return;const tasks=(await r.json()).tasks||[],completed=tasks.filter(t=>t.status==='completed').sort((a,b)=>b.updated_at-a.updated_at)[0],token=completed?completed.id+':'+completed.updated_at:'';if(lastResult.current!==null&&token!==lastResult.current){window.dispatchEvent(new Event('eetee-card-updated'));window.dispatchEvent(new Event('eetee-image-corrected'))}lastResult.current=token}catch{}}
  poll();const timer=setInterval(poll,30000);return()=>clearInterval(timer)
 },[status])
 const owner=status==='authenticated'&&pathname!=='/login'
 const counts=useQueueCounts(owner,pathname)
 return <div className={owner?styles.shell:styles.publicShell}>{owner&&<aside key="rail" className={styles.rail}><Link className={styles.brand} href="/admin">eetee<span>OWNER WORKSPACE</span></Link><nav aria-label="Workspace modules"><p className={styles.groupLabel}>WORKFLOW</p>{workflow.map(([href,icon,label])=>{
  const key=href.split('/').pop(), count=counts[key]
  return <Link key={href} href={href} aria-current={modulePath(pathname)===href?'page':undefined}
    aria-label={count==null?label:label+', '+count+(count===1?' card':' cards')}>
   <span aria-hidden="true">{icon}</span>{label}
   {Number.isInteger(count)&&<b aria-hidden="true" className={styles.badge} data-queue={key} data-empty={count===0}>{count}</b>}
  </Link>
 })}<p className={styles.groupLabel}>MANAGE & EXPLORE</p>{management.map(([href,icon,label])=><Link key={href} href={href} aria-current={modulePath(pathname)===href?'page':undefined}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav><button onClick={()=>signOut({callbackUrl:'/'})}>Sign out</button></aside>}<div key="work" className={owner?styles.work:styles.publicWork}>{owner&&<header key="top" className={styles.top}><span>{modules.find(([href])=>href===modulePath(pathname))?.[2]||'Collection workspace'}</span><small>Owner mode · {pathname==='/cards'||pathname==='/team-sets'?'Browsing the buyer experience':'Private workspace'}</small><button className={styles.mobileSignOut} onClick={()=>signOut({callbackUrl:'/'})}>Sign out</button></header>}<div key="page" className={owner?styles.page:styles.publicPage}>{children}</div></div></div>
}
