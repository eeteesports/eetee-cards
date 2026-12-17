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
const grade=c=>c.graded?[c.grader,c.grade].join(' '):''
export const priceKey=c=>createHash('sha256').update(JSON.stringify([
 c.player,c.year,c.brand,c.set,c.number,c.family,c.parallel,c.autograph,c.memorabilia,
 c.rookie,c.sport,grade(c),runOf(c),c.condition,c.conditionCode,
])).digest('hex')
const variants=/\b(?:refractor|xfractor|prizm|holo|silver|red|gold|green|blue|black|purple|white|orange|aqua|yellow|pink|teal|rainbow|laser|lazer|wave|cracked|ice|sparkle|disco|shimmer|pulsar|variation|foil|lightboard|geometric|logo|speckle|camo|die cut|neon|leather|lava|mojo|glitter|superfractor|sapphire|atomic|raywave|short print|ssp|sp)\b/g
function matchesCard(c,title) {
 const text=key(title),number=key(c.number)
 if(!number||!has(text,c.player)||!has(text,String(c.year).slice(0,4))||!has(text,number))return false
 if(!has(text,key(c.set).replace(/ (football|baseball|basketball|hockey)$/,''))||
    !has(text,parallelLabel(c.family))||!has(text,parallelLabel(c.parallel)))return false
 if(/\b(lot|pick|choose|reprint|digital|break|custom|pack|damaged|crease|case hit lot)\b/.test(text))return false
 if(!!c.autograph!==/\b(auto|autograph|autographed|signed)\b/.test(text)||
    !!c.memorabilia!==/\b(relic|patch|memorabilia|mem|jersey swatch)\b/.test(text)||
    !!c.graded!==/\b(psa|bgs|sgc|cgc|beckett|graded)\b/.test(text)|| !has(text,grade(c)))return false
 const run=runOf(c)
 if(run ? !new RegExp('/\\s*0*'+Number(run)+'\\b').test(title) : /\/\s*\d+\b/.test(title))return false
 const expected=key([release(c),c.parallel,c.player,c.brand].join(' '))
 return (text.match(variants)||[]).every(word=>has(expected,word))
}

export function matchingPrice(card,items,now=Date.now()) {
 // Avoid comparisons across conditions, unverified print runs or unusual stamps.
 if((card.conditionCode && !['400010','2750'].includes(card.conditionCode))||
    (card.serial && !Number(runOf(card))) || !card.graded && /poor|fair|crease|damaged|very good|excellent/i.test(card.condition||''))return null
 const distinct=new Map()
 for(const item of items){
  if(!item.url || !Number.isFinite(item.price) || item.price<=0 || !matchesCard(card,item.title))continue
  if(item.source==='sold'){
   const age=now-Date.parse(item.date)
   if(!(age>=0&&age<90*86400000))continue
  }else if(item.source!=='active')continue
  distinct.set(item.url.split('?')[0],item)
 }
 const sold=[...distinct.values()].filter(x=>x.source==='sold')
 const comparables=sold.length>=2?sold:[...distinct.values()].filter(x=>x.source==='active')
 if(comparables.length<(sold.length>=2?2:3))return null
 const prices=comparables.map(x=>x.price).sort((a,b)=>a-b),m=Math.floor(prices.length/2)
 if(prices.at(-1)>prices[0]*3)return null
 const value=(prices[m]+prices[Math.floor((prices.length-1)/2)])/2
 return {ask:Math.max(.49,Math.round((value+.01)*2)/2-.01),value,
  source:sold.length>=2?'eBay sold':'eBay active asking prices',comparables}
}

export async function priceChecks(db,tables) {
 if(!tables.has('ready_price_checks'))return new Map()
 const rows=(await db.execute('SELECT * FROM ready_price_checks')).rows
 return new Map(rows.map(r=>[r.fingerprint,{...r,pricing:r.data?JSON.parse(r.data):null}]))
}

// Only the existing authenticated capture cron runs lookups. UI reads never
// submit cards, and human edits always take precedence over a recommendation.
export async function pricePending(db,cards,fetchComps=fetchEbayComps) {
 if(!cards.length)return 0
 await db.execute(`CREATE TABLE IF NOT EXISTS ready_price_checks(
   fingerprint TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, outcome TEXT NOT NULL, data TEXT, attempts INTEGER NOT NULL)`)
 const work=[...new Map(cards.map(card=>[priceKey(card),card])).entries()].slice(0,24)
 const deadline=Date.now()+35000
 let count=0
 for(let i=0;i<work.length && Date.now()<deadline;i+=4){
  const writes=await Promise.all(work.slice(i,i+4).map(async([id,c])=>{
   let timer,result
   try {
    const terms=[release(c),'#'+String(c.number).replace(/^#/,''),c.autograph?'auto':'',c.memorabilia?'relic':''].filter(Boolean).join(' ')
    result=await Promise.race([fetchComps(c.player,c.year,terms,c.brand,parallelLabel(c.parallel),grade(c),runOf(c)),
     new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8500)})])
   } catch {result=null} finally {clearTimeout(timer)}
   const unavailable=!result||result.dataType==='error'
   const found=unavailable?null:matchingPrice(c,result.items||[])
   return {sql:`INSERT INTO ready_price_checks VALUES(?,?,?,?,1) ON CONFLICT(fingerprint)
     DO UPDATE SET checked_at=excluded.checked_at,outcome=excluded.outcome,data=excluded.data,attempts=attempts+1
     WHERE ready_price_checks.outcome='unavailable'`,
    args:[id,Date.now(),unavailable?'unavailable':found?'matched':'insufficient',found?JSON.stringify(found):null]}
  }))
  await db.batch(writes,'write')
  count+=writes.length
 }
 return count
}
