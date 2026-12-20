import {createHash} from 'node:crypto'
import {fetchEbayComps} from './ebay.js'
import {parallelLabel} from './readyTerms.mjs'

// Keep market research independent of copy facts, listing prices and the
// scanner snapshot. An answer for another finish can never price this copy.
const key=v=>String(v??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
 .replace(/\bx[- ]?fractor\b/g,'xfractor').replace(/[^a-z0-9]+/g,' ').trim()
const has=(s,phrase)=>!phrase||(' '+s+' ').includes(' '+key(phrase)+' ')
const runOf=c=>String(c.printRun||String(c.serial||'').match(/\/\s*(\d+)$/)?.[1]||'')
const release=c=>[c.set||c.brand,parallelLabel(c.family)].filter(Boolean).join(' ')
const product=c=>String((key(c.set)===key(c.family)?c.brand:c.set||c.brand)||'')
 .replace(/^\d{4}(?:[-–]\d{2,4})?\s+/,'').replace(/ (?:football|baseball|basketball|hockey)$/i,'')
const grade=c=>c.graded?[c.grader,c.grade].join(' '):''
export const priceKey=c=>createHash('sha256').update(JSON.stringify([
 c.player,c.year,c.brand,c.set,c.number,c.family,c.parallel,c.autograph,c.memorabilia,
 c.rookie,c.sport,grade(c),runOf(c),c.condition,c.conditionCode,
])).digest('hex')
// Search compactly. Require the full identity again when examining a result.
export function marketArgs(c){
 const set=product(c)
 const family=parallelLabel(c.family).replace(/^Base /i,'')
 const insert=key(family)===key(set)||/^(Topps All-Rookie Team|Rated Rookie|Legends|(?:\d{4} )?MLB All-Star Game|Rookie Variation Autographs)$/i.test(family)?'':family
 const terms=[set,insert,'#'+String(c.number).replace(/^#/,''),c.autograph?'auto':'',c.memorabilia?'relic':''].filter(Boolean).join(' ')
 const parallel=parallelLabel(c.parallel).replace(/,|\band\b/gi,' ').replace(/\s+/g,' ').trim()
 return [c.player,c.year,terms,c.brand,parallel,grade(c),runOf(c),{ready:true}]
}
const variants=/\b(?:refractor|xfractor|x factor|xfactor|chrome|optic|pigskin|preview|touchdown|prizm|holo|silver|red|gold|green|blue|black|purple|white|orange|aqua|yellow|pink|teal|rainbow|laser|lazer|wave|cracked|ice|sparkle|disco|shimmer|pulsar|variation|foil|lightboard|geometric|logo|speckle|camo|die cut|neon|leather|lava|mojo|glitter|superfractor|sapphire|atomic|raywave|short print|ssp|sp|velocity|shock|seams|sepia|negative|maroon|magenta|bronze|platinum|zebra|checkerboard|checker|scope|fast break|cosmic|logofractor|ripple|micro|tiger|snake|spectrum|flash|prism|update|swingman|frozenfractor|fanatics|image variation|stadium club|bowman)\b/g
const canonical=v=>key(v).replace(/\bred white (?:and )?blue\b|\brwb\b/g,'red white blue')
 .replace(/\bred (?:and )?blue prizm shock\b/g,'red blue shock prizm').replace(/\bred and blue\b/g,'red blue')
 .replace(/\bray wave\b/g,'raywave').replace(/\bchrome update series\b/g,'chrome update')
 .replace(/\b([a-z]) ([a-z])\b/g,'$1$2')
const includes=(text,name)=>!name||(' '+text+' ').includes(' '+canonical(name)+' ')
function matchesCard(c,title) {
 const text=canonical(title),number=key(c.number),year=String(c.year||'').slice(0,4)
 if(!number||!c.player||!year||c.graded&&(!c.grade||!c.grader)||!includes(text,c.player)||!has(text,year))return false
 // A print run, jersey number or grade alone cannot stand in for the card number.
 const unnumbered=String(title).replace(/(?:\d+)?\s*\/\s*\d+\b/g,' ')
  .replace(/\b(?:19|20)\d{2}(?:[-–]\d{2,4})?\b/g,' ')
  .replace(/\b(?:psa|bgs|sgc|cgc|beckett)\s*\d+(?:\.\d+)?\b/gi,' ')
 const marked=[...unnumbered.matchAll(/#\s*([a-z]*\d+|[a-z]+[-‐‑–][a-z0-9-]+)\b/gi)]
 if(!includes(canonical(unnumbered),number)||marked.some(m=>key(m[1])!==number))return false
 const set=canonical(product(c))
 const family=canonical(parallelLabel(c.family)).replace(/^base /,'')
 const parallel=canonical(parallelLabel(c.parallel))
 const subset=/^(?:topps all rookie team|rated rookie|legends|(?:\d{4} )?mlb all star game)$/.test(family)||
   (family==='rookie variation autographs'&&c.autograph&&/^rra /.test(number))
 if(!set||!includes(text,set)||(!subset&&!includes(text,family))||!includes(text,parallel))return false
 if(/\b(lot|pick|choose|reprint|digital|break|custom|pack|damaged|crease|case hit lot|bundle|you select|complete your|jumbo box|your choice|proxy|replica|see note|see desc|read description)\b/.test(text))return false
 if(!!c.autograph!==/\b(auto|autograph|autographs|autographed|signed)\b/.test(text)||
    !!c.memorabilia!==/\b(relic|patch|memorabilia|mem|jersey swatch)\b/.test(text)||
    !!c.graded!==/\b(psa|bgs|sgc|cgc|beckett|graded)\b/.test(text)|| !includes(text,grade(c)))return false
 const run=runOf(c)
 if(run ? !new RegExp('/\\s*0*'+Number(run)+'\\b').test(title) : /\/\s*\d+\b/.test(title))return false
 const expected=canonical([release(c),c.parallel,c.player,c.brand].join(' '))
 return (text.match(variants)||[]).every(word=>has(expected,word))
}

const day=86400000
const itemId=item=>item.itemId||String(item.url).match(/\/itm\/(?:[^/]+\/)?(\d+)\b/)?.[1]
export function marketEvidence(card,items,now=Date.now(),market={}) {
 if((card.conditionCode && !['400010','2750'].includes(card.conditionCode))||
    (card.serial && !Number(runOf(card))) || !card.graded && /poor|fair|crease|damaged|very good|excellent/i.test(card.condition||''))return []
 const distinct=new Map()
 for(const item of [...(items||[]),...(market.sales||[])]){
  if(!item?.url||!Number.isFinite(item.price)||item.price<=0||!matchesCard(card,item.title))continue
  if(item.condition&&(/graded/i.test(item.condition)&&!/ungraded/i.test(item.condition))!==!!card.graded)continue
  const id=itemId(item)
  if(item.source==='sold'){
   const age=now-Date.parse(item.date)
   if(!(age>=0&&age<90*day))continue
  }else if(item.source!=='active'||market.own?.has(String(id)))continue
  if(!/^\d+$/.test(id))continue
  const url='https://www.ebay.com/itm/'+id
  if(distinct.get(url)?.source==='sold'&&item.source!=='sold')continue
  distinct.set(url,{url,title:item.title,source:item.source,price:item.price,date:item.date,
   ...(item.sellerSale?{sellerSale:true}:{})})
 }
 return [...distinct.values()]
}

function median(prices){
 const m=Math.floor(prices.length/2)
 return (prices[m]+prices[Math.floor((prices.length-1)/2)])/2
}

export function recommendation(items) {
 const sold=items.filter(x=>x.source==='sold')
 const comparables=sold.length>=2?sold:items.filter(x=>x.source==='active')
 if(comparables.length<(sold.length>=2?2:3))return null
 const prices=comparables.map(x=>x.price).sort((a,b)=>a-b)
 if(Math.round(prices.at(-1)*100)>Math.round(prices[0]*100)*3)return null
 const value=median(prices)
 return {ask:Math.max(.49,Math.round((value+.01)*2)/2-.01),value,
  source:sold.length>=2?'eBay sold':'eBay active asking prices',comparables:items}
}
export function matchingPrice(card,items,now=Date.now()){
 return recommendation(marketEvidence(card,items,now))
}

// Keep the matches even if there is no defensible single price.
export async function lookupMarket(card,fetchComps=fetchEbayComps,market={}) {
 let timer,result
 try {
  result=await Promise.race([fetchComps(...marketArgs(card)),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8500)})])
 } catch {result=null} finally {clearTimeout(timer)}
 const checkedAt=Date.now()
 const comparables=marketEvidence(card,result?.items,checkedAt,market)
 return {checkedAt,unavailable:!result||result.dataType==='error',comparables,
  value:null,ask:null,...recommendation(comparables)}
}

const dollars=n=>'$'+n.toFixed(2)
const shortDate=d=>new Date(/^\d{4}-\d{2}-\d{2}$/.test(d)?d+'T12:00:00Z':d).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'})
function range(items){
 const prices=items.map(item=>item.price),low=Math.min(...prices),high=Math.max(...prices)
 return dollars(low)+(low===high?'':'–'+dollars(high))
}
export function priceDisplay(card,pricing,market={},now=Date.now()){
 const [player,year,set,,parallel,grade,run]=marketArgs(card)
 const keywords=[player,year,set,parallel,grade,run&&'/'+run].filter(Boolean).join(' ')
 const search='https://www.ebay.com/sch/i.html?_nkw='+encodeURIComponent(keywords)+'&_sacat=261328'
 // Re-read paid lines so a later refund cannot remain a comparable.
 const cached=Array.isArray(pricing?.comparables)?pricing.comparables.filter(i=>!i?.sellerSale||!market.sales):[]
 const items=marketEvidence(card,cached,now,market)
 const sold=items.filter(i=>i.source==='sold').sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))
 const active=items.filter(i=>i.source==='active').sort((a,b)=>a.price-b.price)
 const suggestion=recommendation(items)
 const stale=pricing?.checkedAt && now-pricing.checkedAt>=7*day
 const basis=[]
 if(sold.length){
  const own=sold.every(i=>i.sellerSale),label=own?'paid sale':'eBay sale'
  basis.push(sold.length+' '+label+(sold.length>1?'s':'')+(own?' from your store':'')+' in 90 days · '+range(sold)+' (latest '+shortDate(sold[0].date)+')')
 }
 if(active.length)basis.push(active.length+' active asking price'+(active.length>1?'s':'')+' · '+range(active)+
   (pricing?.checkedAt?' on '+shortDate(pricing.checkedAt):'')+
   (!suggestion&&active.length>=3?' · median '+dollars(median(active.map(i=>i.price))):''))
 const links=[]
 for(const list of [sold,active]){
  const examples=list.length<=3?list:[list[0],list[Math.floor(list.length/2)],list.at(-1)]
  for(const i of examples)links.push({url:i.url,title:i.title,
   label:(i.source==='sold'?'Sold '+shortDate(i.date):'Ask')+' '+dollars(i.price)})
 }
 const suggestedPrice=stale&&sold.length<2?null:suggestion?.ask??null
 let priceNote=''
 if(stale)priceNote='Refresh due'
 else if(pricing?.unavailable)priceNote='Listing search unavailable'
 else if(!suggestion&&items.length)priceNote=sold.length>=2||active.length>=3?'Prices vary too widely for a suggestion':'Too few matches for a suggestion'
 else if(!items.length)priceNote=pricing?'No reliable matches saved':'Awaiting nightly price check'
 return {suggestedPrice,priceBasis:basis.join(' · '),priceNote,priceLinks:links,
  priceSource:suggestedPrice==null?'':sold.length>=2?'sales':'listings',
  soldSearch:search+'&LH_Sold=1&LH_Complete=1',activeSearch:search+'&LH_BIN=1'}
}

export async function priceChecks(db,tables,cards) {
 if(!cards.length||!tables.has('ready_price_checks'))return new Map()
 const keys=new Set(cards.flatMap(c=>[priceKey(c),priceKey({...c,conditionCode:''})]))
 const rows=(await db.execute({sql:'SELECT * FROM ready_price_checks WHERE fingerprint IN (SELECT value FROM json_each(?))',
  args:[JSON.stringify([...keys])]})).rows
 return new Map(rows.map(r=>[r.fingerprint,{...r,pricing:r.data?JSON.parse(r.data):null}]))
}

// Only the existing authenticated capture cron runs lookups. UI reads never
// submit cards, and human edits always take precedence over a recommendation.
export async function pricePending(db,cards,fetchComps=fetchEbayComps,market={}) {
 if(!cards.length)return 0
 await db.execute(`CREATE TABLE IF NOT EXISTS ready_price_checks(
   fingerprint TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, outcome TEXT NOT NULL, data TEXT, attempts INTEGER NOT NULL)`)
 const work=[...new Map(cards.map(card=>[priceKey(card),card])).entries()].slice(0,24)
 const deadline=Date.now()+35000
 let count=0
 for(let i=0;i<work.length && Date.now()<deadline;i+=4){
  const writes=await Promise.all(work.slice(i,i+4).map(async([id,c])=>{
   const found=await lookupMarket(c,fetchComps,market)
   return {sql:`INSERT INTO ready_price_checks VALUES(?,?,?,?,1) ON CONFLICT(fingerprint)
     DO UPDATE SET checked_at=excluded.checked_at,outcome=excluded.outcome,data=excluded.data,attempts=CASE WHEN excluded.outcome='unavailable' AND ready_price_checks.outcome='unavailable'
       THEN ready_price_checks.attempts+1 ELSE 1 END
     WHERE ready_price_checks.checked_at<excluded.checked_at`,
    args:[id,found.checkedAt,found.unavailable?'unavailable':found.ask?'matched':'insufficient',JSON.stringify(found)]}
  }))
  await db.batch(writes,'write')
  count+=writes.length
 }
 return count
}
