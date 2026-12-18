import {xmlEscape} from './listingDraft.mjs'

const words=value=>String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
const optional=value=>['base','base set','none'].includes(words(value))?'':words(value)
const product=(value,year)=>words(value).replace(new RegExp('^'+words(year)+' '),'')
const array=v=>v==null?[]:[v].flat()
export function candidates(meta,listings){
 const player=words(meta.player),number=words(meta.number)
 if(!player||!number)return []
 return listings.filter(l=>{
  const text=' '+words(l.title)+' '
  return !l.scheduled && l.format==='Buy It Now' && text.includes(' '+player+' ') &&
    text.includes(' '+number+' ') && text.includes(' '+words(meta.year)+' ')
 })
}

export function eligibleCapture(card){
 const m=card.metadata,r=card.capture
 return Boolean(r?.hasInventory && !r.issue && r.identity?.pair===true && (r.reference||r.resolution?.source==='owner') &&
  ['Single','Pricing research'].includes(r.disposition) && !card.decision && !card.suggested && card.ownership==='owned' &&
  card.photoHashes.front && card.photoHashes.back && card.photoHashes.front!==card.photoHashes.back &&
  r.identity.finish===(optional(m.parallel)?'parallel':'base') &&
  [m.player,m.year,m.set,m.brand,m.number,m.sport].every(words) && m.teams?.length===1 &&
  m.graded===false && m.autograph===false && m.memorabilia===false && typeof m.rookie==='boolean' &&
  !m.serial && !m.printRun && !m.grader && !m.grade && !r.identity.serial && !r.identity.printRun &&
  (!m.condition||words(m.condition)==='near mint or better') && parseInt(m.year,10)>=2020)
}

const single='Images shown are of the exact card you will receive, no stock photography used.'
const pair='Price is for one card. Photos 1 and 2 show the first copy. Photos 3 and 4 show the second copy. You will receive one of the exact cards shown. No stock photography used.'
const multiple='Price is for one card. Each front is followed by the back of the same copy. You will receive one of the exact cards shown. No stock photography used.'
function description(item){
 const text=String(item.Description||'').replace(/<\/?(p|div)>/gi,'').trim()
 for(const suffix of [single,pair,multiple]){
  if(!text.endsWith(suffix))continue
  const intro=text.slice(0,-suffix.length).trim()
  if(intro && (intro.length>120 || /[<>]|\b(damage|corner|edge|crease|wear|lot|scratch|print line|dent|defect|stain|surface)\b/i.test(intro)))return null
  return [intro,multiple].filter(Boolean).join(' ')
 }
 return null
}

// Older captures sometimes stored Topps Chrome as the manufacturer and
// the insert name as the set. Keep the printed insert and product distinct.
function release(brand,set,family,year){
 const maker=words(brand),name=product(set,year)
 if(maker==='topps chrome' && (name===optional(family)||name==='chrome'||name==='topps chrome'))return ['topps','topps chrome']
 return [maker,name]
}
export function exactItem(item,m){
 const names=array(item?.ItemSpecifics?.NameValueList)
 const a=Object.fromEntries(names.map(f=>[f.Name,f.Value]))
 const price=item?.SellingStatus?.CurrentPrice
 const features=array(a.Features).map(words)
 const pics=array(item?.PictureDetails?.PictureURL)
 const sold=Number(item?.SellingStatus?.QuantitySold),count=Number(item?.Quantity)-sold
 if(!/^\d+$/.test(item?.ItemID)||!(/^(?:eetee-[a-f0-9]{16}|ET-(?!TL-).+)$/.test(item.SKU)) ||
   item.ListingType!=='FixedPriceItem'||item.SellingStatus?.ListingStatus!=='Active'||item.Variations||
   item.PrimaryCategory?.CategoryID!=='261328'||item.ConditionID!=='4000'||
   item.ConditionDescriptors?.ConditionDescriptor?.Value!=='400010'||
   item.Currency!=='USD'||price?.['@_currencyID']!=='USD'||!(Number(price['#text'])>0)||
   !Number.isSafeInteger(sold)||sold<0||!Number.isSafeInteger(count)||count<1||
   pics.length>22||new Set(pics).size!==pics.length||!pics.every(url=>/^https:\/\/i\.ebayimg\.com\//.test(url))||
   !description(item)||names.length!==Object.keys(a).length||a['Serial Number']||a['Print Run']||a['Grade']||
   words(a.Autographed)!=='no'||features.some(f=>/serial|memorabilia|autograph|relic|variation|short print|printing plate/.test(f))||
   features.includes('rookie')!==m.rookie||(!m.parallel&&features.some(f=>f.includes('parallel')))||
   (!optional(m.family)&&features.includes('insert'))||/\b(?:lot|auto|autograph|relic|patch|variation|ssp|sp|graded|psa|bgs)\b|\/\d+/i.test(item.Title))return false
 const fields=[['Player/Athlete',m.player],['Sport',m.sport],['Season',m.year],
   ['Card Number',m.number],['Team',m.teams[0]]]
 return fields.every(([key,v])=>typeof a[key]==='string'&&words(a[key])===words(v)) &&
  [a.Manufacturer,a.Set].every(v=>typeof v==='string'&&words(v)) &&
  JSON.stringify(release(a.Manufacturer,a.Set,a['Insert Set'],m.year))===JSON.stringify(release(m.brand,m.set,m.family,m.year)) &&
  optional(a['Parallel/Variety'])===optional(m.parallel) && optional(a['Insert Set'])===optional(m.family) &&
  (words(item.Title).match(/\b(refractor|prizm|holo|wave|x fractor|shimmer|foil|rainbow|silver|gold|pink|purple|blue|green|red|black|orange)\b/g)||[])
    .every(word=>[m.player,m.teams[0],m.set,m.family,m.parallel].some(v=>(' '+words(v)+' ').includes(' '+word+' ')))
}

export function revision(item,members,available,copyId,pictures){
 const urls=array(item.PictureDetails.PictureURL)
 const count=Number(item.Quantity)-Number(item.SellingStatus.QuantitySold)
 const desc=description(item)
 if(!desc||!count||count!==available.length||members.includes(copyId)||new Set(members).size!==members.length||
   urls.length!==members.length*2||pictures.length!==2||!available.every(id=>members.includes(id)))throw Error('Unreconciled copies or gallery')
 const gallery=available.flatMap(id=>urls.slice(2*members.indexOf(id),2*members.indexOf(id)+2)).concat(pictures)
 if(new Set(gallery).size!==gallery.length||gallery.length>24)throw Error('Cannot verify distinct photos')
 const quantity=count+1
 const xml='<Item><ItemID>'+item.ItemID+'</ItemID><Quantity>'+quantity+'</Quantity><Description>'+xmlEscape(desc)+
  '</Description><PictureDetails>'+gallery.map(url=>'<PictureURL>'+xmlEscape(url)+'</PictureURL>').join('')+'</PictureDetails></Item>'
 return {xml,quantity,description:desc,gallery,members:[...available,copyId],sold:Number(item.SellingStatus.QuantitySold)}
}
export function confirmed(item,before,plan){
 return item.ItemID===before.ItemID && item.SKU===before.SKU && item.Title===before.Title &&
  item.SellingStatus.ListingStatus==='Active' && Number(item.Quantity)===plan.quantity+plan.sold &&
  Number(item.SellingStatus.CurrentPrice['#text'])===Number(before.SellingStatus.CurrentPrice['#text']) &&
  JSON.stringify(item.PictureDetails.PictureURL)===JSON.stringify(plan.gallery) && item.Description.includes(multiple)
}

export function soldMembers(line,inventory,published){
 if(!Number.isSafeInteger(line.quantity)||line.quantity<1||!published.sku||
    (line.sku&&line.sku!==published.sku)||line.legacyItemId!==published.item_id)return []
 const ids=JSON.parse(published.copies)
 if(!Array.isArray(ids)||new Set(ids).size!==ids.length)return []
 const result=[]
 for(const id of ids){
  const rows=inventory.filter(r=>r.copy_id===id)
  if(rows.length>1)return []
  const row=rows[0]
  if(!row||row.lock==='sold')continue
  if(row.card.ownership!=='owned'||row.lock!=='marketplace'||row.receiptItem!==line.legacyItemId||
     (row.card.ebayListingId&&String(row.card.ebayListingId)!==line.legacyItemId))return []
  result.push(row)
  if(result.length===line.quantity)return result
 }
 return []
}
