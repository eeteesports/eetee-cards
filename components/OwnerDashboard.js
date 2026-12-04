'use client'

import {useState} from 'react'
import Link from 'next/link'
import {allContinents,states} from '@/lib/salesRollup.mjs'
import {useOwnerQueue} from './useOwnerQueue'
import styles from './OwnerDashboard.module.css'

const fmt=new Intl.NumberFormat('en-US')
const countries=new Intl.DisplayNames('en',{type:'region'})
const safe=n=>n==null?'—':fmt.format(n)

function SalesMap({destinations}){
 const [state,setState]=useState(null)
 const {byState,byCountry,byContinent}=destinations
 const reached=states.filter(([code])=>byState[code]).length
 const continentCount=allContinents.filter(name=>byContinent[name]).length
 const stateName=states.find(([code])=>code===state)?.[1]
 return <section className={styles.section}>
  <h2>Sales destinations</h2>
  <div className={styles.geography}>
   <div>
    <div className={styles.goal}><h3>50-state goal</h3><strong>{reached} of 50</strong></div>
    <progress value={reached} max={50} aria-label="States reached"/>
    <div className={styles.map} aria-label="Map of U.S. states with verified sales">
     {states.map(([code,name,row,column])=><button key={code} style={{gridRow:row,gridColumn:column}} data-reached={Boolean(byState[code])} aria-pressed={state===code}
      onClick={()=>setState(code)} title={name+': '+(byState[code]||0)+' orders'} aria-label={name+', '+(byState[code]||0)+' orders'}>{code}</button>)}
    </div>
    {stateName&&<p aria-live="polite"><strong>{stateName}</strong> · {byState[state]||0} {(byState[state]||0)===1?'order':'orders'}</p>}
   </div>
   <div>
    <div className={styles.goal}><h3>Continent goal</h3><strong>{continentCount} of {allContinents.length}</strong></div>
    <progress value={continentCount} max={allContinents.length} aria-label="Continents reached"/>
    <ul className={styles.regions}>
     {allContinents.map(name=><li key={name}><span data-reached={Boolean(byContinent[name])}>{name}</span><strong>{byContinent[name]||0}</strong></li>)}
    </ul>
    {Object.keys(byCountry).some(code=>code!=='US')&&<details><summary>Countries and territories</summary><ul className={styles.regions}>
     {Object.entries(byCountry).sort((a,b)=>b[1]-a[1]).map(([code,count])=><li key={code}><span>{countries.of(code)}</span><strong>{count}</strong></li>)}
    </ul></details>}
   </div>
  </div>
 </section>
}

export default function OwnerDashboard(){
 const {data,error,loading,refresh}=useOwnerQueue('/api/admin/dashboard')
 return <section className={styles.page}>
  <header className={styles.heading}><h1>Dashboard</h1><button disabled={loading} onClick={refresh}>{loading?'Refreshing…':'Refresh'}</button></header>
  {error&&<p role="alert">{error}</p>}
  {!data&&loading&&<p role="status">Loading your dashboard…</p>}
  {data&&<>
   <section className={styles.metrics} aria-label="Key metrics">
    {[
     ['Cards in inventory',data.inventory.owned,'/admin/inventory'],
     ['Added this week',data.inventory.week,'/admin/batches'],
     ['Added this month',data.inventory.month,'/admin/batches'],
     ['Orders this month',data.sales.month.orders,'/admin/active'],
     ['Cards sold this month',data.sales.month.cards,'/admin/active']
    ].map(([label,value,link])=><Link className={styles.metric} href={link} key={label}><strong>{safe(value)}</strong><span>{label}</span></Link>)}
   </section>
   <div className={styles.tasks}>
    <Link href="/admin/ready"><strong>{safe(data.ready)}</strong> cards ready for review</Link>
    <Link href="/admin/active?view=shipping"><strong>{safe(data.shipping)}</strong> paid orders to ship</Link>
   </div>
   <SalesMap destinations={data.destinations}/>
   <p className={styles.note}>{safe(data.sales.total.orders)} tracked orders and {safe(data.sales.total.cards)} cards sold
    {data.sales.firstDate?' since '+data.sales.firstDate:''} across eBay and eetee.cards.
    {data.sales.total.unmeasured>0?' '+safe(data.sales.total.unmeasured)+' sold lots had no verified card count.':''}
    {data.sales.ebaySince?' eBay coverage begins '+data.sales.ebaySince+'.':''}
    {!data.ordersLive?' Live eBay data is unavailable. Totals show verified eetee.cards orders.':''}</p>
  </>}
 </section>
}
