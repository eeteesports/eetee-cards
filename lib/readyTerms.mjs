import {lotAmount} from './teamLotTerms.mjs'
import {cardBadges} from './cardBadges.mjs'
import {cardDetailLabel} from './cardLabels.mjs'
import {isBase} from './flagFields.mjs'

const clean = v => String(v ?? '').trim().replace(/\s+/g,' ')
const yes = v => v === true || /^yes$/i.test(clean(v))
export const holding = kind => kind==='collection' || kind==='hold'
export const destinations = {
  teamlot:'Team Lots', both:'eBay + eetee.cards', ebay:'eBay only', site:'eetee.cards only', auction:'eBay auction',
  hold:'Hold for later', collection:'Personal collection',
}

export function readyFacts(card, identity={}) {
  const flag=(name,alias)=>yes(Object.hasOwn(card,name) ? card[name] : card[alias] ?? identity[name] ?? identity[alias])
  return {
    brand:card.brand, family:card.family, sport:card.sport, teams:card.teams,
    autograph:flag('autograph','autographed'), memorabilia:flag('memorabilia','relic'),
    graded:flag('graded','graded'), grade:card.grade, grader:card.grader,
    rookie:flag('rookie','rookie'), printRun:card.printRun ?? card.print_run ?? identity.printRun,
  }
}
export const parallelLabel = name => isBase(name) ? '' : cardDetailLabel({parallel:name})
export function readyTitle(card) {
  const words=[]
  const set=clean(card.set)
  const product=set.toLowerCase().startsWith(clean(card.year).toLowerCase()+' ') ? set.slice(clean(card.year).length).trim() : set
  const brand=clean(card.brand).replace(/^Panini America$/i,'Panini')
  for (let part of [card.year,brand,product,parallelLabel(card.family),parallelLabel(card.parallel)]) {
    part=clean(part)
    if(!part) continue
    const next=part.split(' ')
    let overlap=Math.min(next.length,words.length)
    while(overlap && words.slice(-overlap).join(' ').toLowerCase()!==next.slice(0,overlap).join(' ').toLowerCase()) overlap--
    words.push(...next.slice(overlap))
  }
  return [...words,clean(card.player),clean(card.number)?'#'+clean(card.number).replace(/^#\s*/,''):''].filter(Boolean).join(' ')
}
export function proposedTitle(card) {
  const base=readyTitle(card)
  const stamp=clean(card.serial)
  const run=card.printRun && !stamp.includes('/') ? '/'+card.printRun : ''
  const extras=[
    card.graded && card.grader && card.grade ? card.grader+' '+card.grade : '',
    card.rookie && !/\bRC\b/i.test(base)?'RC':'',
    card.autograph && !/\b(auto|autograph[s]?)\b/i.test(base)?'Auto':'',
    stamp+run,card.memorabilia && !/\b(patch|relic|memorabilia)\b/i.test(base)?'MEM':'',
  ].filter(Boolean)
  const short={...card,family:''}
  let title=[base,readyTitle(short),readyTitle({...short,brand:''})].find(t=>t.length<=80)
  if(!title) {
    const name=[clean(card.player),card.number?'#'+clean(card.number).replace(/^#/,''):''].join(' ').trim()
    const release=readyTitle({...short,player:'',number:''})
    title=[release.slice(0,Math.max(0,79-name.length)).trim(),name].filter(Boolean).join(' ').slice(0,80)
  }
  for(const extra of extras)if((title+' '+extra).length<=80)title+=' '+extra
  const team=clean(card.teams?.[0])
  const college=/college|ncaa/i.test(card.league||'')
  for(const suffix of [team,...(college?[]:[team.split(' ').at(-1)])]) {
    if(suffix && !title.toLowerCase().includes(suffix.toLowerCase()) && (title+' '+suffix).length<=80)return title+' '+suffix
  }
  return title.trim()
}
export function checkedTitle(title) {
  if(typeof title!=='string' || !title.trim() || title.length>80 || /[\r\n]/.test(title))
    throw Object.assign(Error('Enter a listing title of 1–80 characters on one line.'),{status:400})
  return title.trim()
}

export function readyBadges(card) {
  const badges=cardBadges(card)
  if (card.memorabilia===true) badges.push({label:'MEM',title:'Memorabilia, patch or relic'})
  return badges.map(badge=>{
    if(!badge.label.startsWith('SN')) return badge
    const stamp=clean(card.serial)
    return {...badge,label:'SN',detail:stamp && !stamp.includes('/') && card.printRun
      ? stamp+'/'+card.printRun : stamp || badge.label.slice(3),title:stamp?'Serial number '+stamp:badge.title}
  })
}

// A catalog ask or a collection value alone isn't market research.
export function researchedPrice(review) {
  if (!review || review.issue || review.disposition==='Pricing research') return null
  const amount=review.ask ?? review.pricing?.ask
  const source=clean(review.pricing?.source || review.basis)
  const cited=review.pricing?.comparables?.some(c=>c?.url && (c.price>0 || /sales estimate/i.test(source)))
  const attributed=/\b(sold|sales?|card\s*ladder|130point|ebay|sportscardspro)\b/i.test(source)
    && !/unavailable|no (?:matching |comparable )?(?:sales|sold)|insufficient|unverified|placeholder/i.test(source)
  return Number.isFinite(amount) && amount>0 && (cited || attributed) ? amount : null
}
export function draftPrice(data, suggested) {
  if(!data) return suggested
  if(data.format==='auction') return data.price
  if(/^(Current eetee\.cards asking price|Saved collection estimate|Batch recommendation)/i.test(data.priceSource||'')) return suggested
  return data.price ?? null
}

const et=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export function easternTime(value) {
  const p=Object.fromEntries(et.formatToParts(value).map(({type,value})=>[type,value]))
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute
}
export function auctionInstant(local) {
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return null
  // Round trip both possible Eastern offsets. Reject DST gaps and ambiguous times.
  const matches=['-04:00','-05:00'].map(offset=>Date.parse(local+offset))
    .filter(ms=>Number.isFinite(ms) && easternTime(ms)===local)
  return matches.length===1 ? new Date(matches[0]).toISOString() : null
}
export function nextAuction(now=Date.now()) {
  const today=easternTime(now).slice(0,10)
  const start=today+'T21:00'
  if(Date.parse(auctionInstant(start))>=now+600000) return start
  return new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10)+'T21:00'
}
const input=value=>value==null?'':Number(value).toFixed(2)
export function initialTerms(card,now=Date.now()) {
  const draft=card.listingTerms || {}
  const auction=draft.format==='auction'
  const kind=card.decision?.kind
  return {
    title:card.title??(card.player?proposedTitle(card):undefined),
    format:holding(kind)?'keep':kind==='site'?'fixed':auction?'auction':'fixed',
    reason:holding(kind)?kind:'hold',
    lot:input(draft.ownerPrice??1),
    bin:input(kind==='site'?card.decision.price_cents/100:auction?card.suggestedPrice:card.price),
    ebay:kind!=='site', site:draft.includeStorefront!==false || auction || kind==='site',
    bid:auction?input(draft.price):'0.99',
    offers:auction?draft.bestOfferEnabled===true:true,
    startMode:auction && draft.startMode==='now'?'now':'scheduled',
    startAt:auction && draft.startAt && Number.isFinite(Date.parse(draft.startAt)) ? easternTime(Date.parse(draft.startAt)) : nextAuction(now),
    duration:auction?draft.duration||7:7,
  }
}
export function destination(t) {
  if(t.format==='teamlot') return 'teamlot'
  if(t.format==='keep') return holding(t.reason)?t.reason:null
  if(t.format==='auction') return 'auction'
  return t.ebay ? t.site?'both':'ebay' : t.site?'site':null
}
export function termsError(t, now=Date.now()) {
  if(t.format==='teamlot'){
    const price=lotAmount(t)
    return /^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(price)&&+price>=0.01&&+price<=1000000?'':'Enter a valid Team Lots price.'
  }
  if(t.title!==undefined)try{checkedTitle(t.title)}catch(e){return e.message}
  if(!destination(t)) return 'Choose at least one location.'
  if(t.format==='keep') return ''
  const auction=t.format==='auction'
  const value=String(auction?t.bid:t.bin).trim()
  if(!/^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(value) || +value<0.01 || +value>1000000)
    return auction?'Enter a valid starting bid.':'Enter a Buy It Now price.'
  if(auction && t.startMode==='scheduled') {
    const at=auctionInstant(t.startAt)
    if(!at) return 'Choose a valid, unambiguous Eastern date and time.'
    if(Date.parse(at)<now+600000) return 'Schedule at least 10 minutes ahead.'
  }
  return ''
}
