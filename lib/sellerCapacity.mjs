// US Store allocations for Sports Trading Cards, eBay help 4163 (Dec 2026).
// Fixed includes the general pool plus the extra eligible category allocation.
const plans={Basic:[1000,10000,250],Premium:[10000,50000,500],Anchor:[25000,75000,1000],Enterprise:[100000,100000,2500]}
const array=x=>x==null?[]:[x].flat()
const number=x=>x!=null&&String(x).trim()&&Number.isFinite(+x)?+x:null
const tag=(name,value)=>'<'+name+'>'+value+'</'+name+'>'
const eligible=id=>['261328','261329'].includes(String(id))
export function monthStart(at){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'numeric',year:'numeric'}).formatToParts(at)
 const value=k=>Number(parts.find(p=>p.type===k).value)
 const utc=Date.UTC(value('year'),value('month')-1,1)
 const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',hourCycle:'h23'}).format(utc))
 return new Date(utc+(24-hour)*3600000).toISOString()
}
export function summarizeLedger(entries,items,level){
 const byId=new Map(items.map(i=>[i.ItemID,i]))
 const seen=new Set()
 let fixed=0,auction=0,unknown=0,paid=0
 for(const e of entries){
  if(e.AccountDetailsEntryType!=='FeeInsertion')continue
  if(!e.RefNumber||seen.has(e.RefNumber))throw Error('Incomplete ledger')
  seen.add(e.RefNumber)
  const item=byId.get(e.ItemID),fee=number(e.NetDetailAmount?.['#text'])
  if(fee==null||e.NetDetailAmount?.['@_currencyID']!=='USD'||!eligible(item?.PrimaryCategory?.CategoryID))unknown++
  else if(item.ListingType==='Chinese')auction++
  else if(['FixedPriceItem','StoresFixedPrice'].includes(item.ListingType))fixed++
  else unknown++
  if(fee>0)paid+=Math.round(fee*100)
 }
 const plan=plans[level]
 const remaining=plan&&!unknown&&!paid?{fixed:Math.max(0,plan[0]+plan[1]-fixed),auction:Math.max(0,plan[2]-auction)}:null
 return {count:seen.size,fixed,auction,unknown,paid:paid/100,remaining}
}
async function pages(call,name,xml,fields){
 const select=['PaginationResult','HasMoreEntries','HasMoreItems',...fields].map(k=>tag('OutputSelector',k)).join('')
 const rows=[]
 for(let p=1;p<=12;p++){
  const r=await call(name,xml+tag('Pagination',tag('EntriesPerPage',200)+tag('PageNumber',p))+select)
  const count=number(r.PaginationResult?.TotalNumberOfPages)
  if(count==null||count>12)throw Error('Incomplete eBay history')
  const batch=array(name==='GetAccount'?r.AccountEntries?.AccountEntry:r.ItemArray?.Item)
  if(!batch.length&&count>0)throw Error('Missing eBay page')
  rows.push(...batch)
  if(p>=count){
   if(r.HasMoreEntries==='true'||r.HasMoreItems==='true'||(r.PaginationResult.TotalNumberOfEntries!=null&&rows.length!==Number(r.PaginationResult.TotalNumberOfEntries)))throw Error('History changed')
   return rows
  }
 }
 throw Error('History too large')
}
export async function sellerCapacity(call,store,at=Date.now()){
 const start=monthStart(at),end=new Date(at).toISOString()
 const [level,selling,entries,items]=await Promise.allSettled([
  store(),
  call('GetMyeBaySelling','<DetailLevel>ReturnAll</DetailLevel><ActiveList><Include>true</Include><Pagination><EntriesPerPage>1</EntriesPerPage></Pagination></ActiveList><SoldList><Include>false</Include></SoldList><UnsoldList><Include>false</Include></UnsoldList><ScheduledList><Include>false</Include></ScheduledList>'),
  pages(call,'GetAccount',tag('AccountHistorySelection','BetweenSpecifiedDates')+tag('BeginDate',start)+tag('EndDate',end)+tag('ExcludeSummary',true),
    ['AccountDetailsEntryType','NetDetailAmount','ItemID','RefNumber','Date'].map(k=>'AccountEntries.AccountEntry.'+k)),
  // Include ended listings and active GTC renewals. New starts alone miss both.
  pages(call,'GetSellerList','<DetailLevel>ReturnAll</DetailLevel>'+tag('EndTimeFrom',start)+tag('EndTimeTo',new Date(at+35*86400000).toISOString()),
    ['ItemID','ListingType','PrimaryCategory.CategoryID'].map(k=>'ItemArray.Item.'+k))
 ])
 const storeLevel=level.value?.storeLevel||null,s=selling.value?.Summary
 let ledger=null
 if(entries.value&&items.value&&entries.value.every(e=>e.AccountDetailsEntryType)){
  try{ledger=summarizeLedger(entries.value,items.value,storeLevel)}catch{}
 }
 return {at,start,storeLevel,active:number(selling.value?.ActiveList?.PaginationResult?.TotalNumberOfEntries),
  quantity:number(s?.QuantityLimitRemaining),amount:s?.AmountLimitRemaining?.['@_currencyID']==='USD'?number(s.AmountLimitRemaining['#text']):null,ledger}
}
const usd=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'})
export function feeNotice(rows,account,publication=false){
 const fees=rows.map(r=>r.feeReport?.entries?.find(f=>f.name==='InsertionFee'))
 const valid=fees.every(f=>f?.currency==='USD'&&Number.isFinite(f.amount)&&f.amount>=0)
 const gross=valid?fees.reduce((a,f)=>a+Math.round(100*f.amount),0)/100:null
 const total=valid&&rows.every(r=>r.feeReport.currency==='USD'&&Number.isFinite(r.feeReport.total))?
   rows.reduce((a,r)=>a+Math.round(100*r.feeReport.total),0)/100:null
 const more=total>gross?' Total listing fees including upgrades '+usd(total)+'.':''
 if(publication)return valid?'eBay reported '+usd(gross)+' in insertion fees for '+rows.length+' published listing(s).'+more:'Incomplete insertion fee receipts. Check eBay’s account ledger.'
 if(!valid)return 'eBay did not return comparable USD insertion fees for every card. Check the individual fee details.'
 const available=account?.ledger?.remaining
 const used={fixed:0,auction:0}
 const eligibleBatch=rows.every(({data})=>eligible(data?.categoryId)&&Object.hasOwn(used,data.format)&&data.startMode!=='scheduled')
 const discount=fees.reduce((a,f)=>a+(f.promotionalDiscount>0&&f.promotionalDiscount<=f.amount?Math.round(f.promotionalDiscount*100):0),0)/100
 const quote='eBay quoted '+usd(gross)+(discount?' before '+usd(discount)+' in discounts':'')+'.'
 const upgrades=total>gross?' Additional listing fees quoted separately at '+usd(+(total-gross).toFixed(2))+'.':''
 if(!available||!eligibleBatch){
  const message=!eligibleBatch?'Scheduled dates or categories require a separate allowance check.':'Monthly coverage unverified.'
  return quote+' '+message+upgrades
 }
 for(const {data} of rows)used[data.format]++
 const excess=Math.max(0,used.fixed-available.fixed)+Math.max(0,used.auction-available.auction)
 // Verify can omit promotional discounts or quote the same remaining slot
 // for multiple items. Apply each available slot once across this batch.
 const basic=account.storeLevel==='Basic'&&fees.every(f=>f.amount===.25&&[undefined,null,0,.25].includes(f.promotionalDiscount))
 if(excess&&discount&&!basic)return quote+' '+excess+' exceed the estimated Store allocation. Check Seller Hub.'+upgrades
 const net=basic?excess*.25:+(gross-discount).toFixed(2)
 const basis=basic&&excess?' '+excess+' beyond the estimated free allocation at $0.25 each.':
  basic&&discount!==gross?' Within the remaining Store allocation.':''
 return 'Estimated insertion fees '+usd(net)+'.'+basis+(discount||basis?' '+quote:'')+upgrades
}
