import {singleTitle,serialDescription} from './singleTitle.mjs'
import {isFrozenFractor,frozenStamp,frozenRun} from './frozenFractor.mjs'
import {defaultPaymentPolicy,needsFixedPricePaymentRepair} from './listingPaymentPolicy.mjs'
const bad=message=>Object.assign(Error(message),{status:400})
export function listingTitle(m,limit=80,includeCaptureFacts=false){
 if(limit<=80)return singleTitle(m,limit)
 const core=[m.year,m.set?.toLowerCase().includes(m.brand?.toLowerCase())?null:m.brand,m.set,m.player,m.number?`#${m.number}`:null,includeCaptureFacts&&m.family!=='Base'?m.family:null,m.parallel,includeCaptureFacts?m.serial:null,includeCaptureFacts&&m.autograph&&!/autograph|auto\b/i.test(m.family||'')?'Auto':null,m.rookie===true?'RC':null,m.graded===true?[m.grader,m.grade].filter(Boolean).join(' '):null].filter(Boolean).join(' ').replace(/\s+/g,' ').trim(),team=m.teams?.[0]||''
 for(const suffix of [team,team.split(' ').slice(-1)[0]])if(suffix&&`${core} ${suffix}`.length<=limit)return `${core} ${suffix}`
 return core.slice(0,limit)
}
const photoNote='Images shown are of the exact card you will receive, no stock photography used.'
export function generatedDescription(text) {
 const prefix=text?.slice(0,-photoNote.length)
 return text===photoNote || (text?.endsWith(photoNote) && /^\d+\/\d+(?: Jersey Match)?(?: First on Print)?(?: Bookend)?\n\n$/.test(prefix))
}
export function initialListing(card,marketplace='ebay'){
 const modern=Number(String(card.metadata.year).match(/^\d{4}/)?.[0])>=2020
 const stamp=isFrozenFractor(card.metadata.parallel) && frozenStamp(card.metadata.serial)
 const m=stamp?{...card.metadata,serial:stamp,printRun:frozenRun}:card.metadata
 const price=card.askingPrice>0?card.askingPrice:card.capture?.disposition!=='Pricing research'&&typeof m.value==='number'&&m.value>0?m.value:null,attributes=Object.fromEntries(Object.entries({'Type':'Sports Trading Card','Player/Athlete':m.player,'Sport':m.sport,'Manufacturer':m.brand,'Set':m.set,'Card Number':m.number,'Season':m.year,'Team':m.teams?.join(' / '),'League':m.league,'Parallel/Variety':m.parallel,'Insert Set':m.family&&m.family!=='Base'?m.family:'','Serial Number':m.serial,'Autographed':m.autograph===null?'':m.autograph?'Yes':'No','Features':m.rookie===true?'Rookie':'','Professional Grader':m.graded===true?m.grader:'','Grade':m.graded===true?m.grade:'','Card Size':'','Material':'','Print Run':m.printRun?String(m.printRun):(m.serial?.match(/\/\s*(\d+)$/)?.[1]||'')}).filter(([,v])=>v))
 return {marketplace,title:listingTitle(m,marketplace==='ebay'?80:150,Boolean(card.capture)),description:[marketplace==='ebay'&&serialDescription(m),photoNote].filter(Boolean).join('\n\n'),attributes,price,format:'fixed',duration:7,conditionId:m.graded===true?'2750':'4000',conditionDescription:m.condition||(modern&&m.graded!==true?'Near mint or better':''),conditionDescriptors:m.graded!==true&&modern?[{name:'40001',value:'400010'}]:[],shippingProfileId:price>20?'271651693012':'271539890012',paymentProfileId:defaultPaymentPolicy('fixed').id,paymentPolicySelection:'automatic',returnProfileId:'271540455012',postalCode:'23112',location:'Midlothian, Virginia',package:{length:7,width:5,height:price>20?2:null,weightOz:price>20?5:2},startMode:'',startAt:'',checks:{images:false,identity:false,copy:false,attributes:false,terms:false},priceSource:card.capture&&price?'Batch recommendation · approve or edit':card.askingPrice>0?'Current eetee.cards asking price · no eBay markup':price?'Saved collection estimate; confirm your asking price.':'No asking price saved. Enter a price.',copySource:'Collection attributes',categoryId:'261328'}
}
export function validateListing(input,{complete=false}={}){
 if(!input||!['ebay','facebook'].includes(input.marketplace))throw bad('Choose a marketplace.')
 const d={marketplace:input.marketplace}
 if(input.duplicateAcknowledged!==undefined&&(!Array.isArray(input.duplicateAcknowledged)||input.duplicateAcknowledged.length>100||input.duplicateAcknowledged.some(id=>typeof id!=='string'||!/^\d{8,20}$/.test(id))))throw bad('Check existing-listing acknowledgements.')
 d.duplicateAcknowledged=[...new Set(input.duplicateAcknowledged||[])]
 d.checks=Object.fromEntries(['images','identity','copy','attributes','terms'].map(k=>[k,input.checks?.[k]===true]))
 d.startMode=['now','scheduled'].includes(input.startMode)?input.startMode:'';d.startAt=typeof input.startAt==='string'?input.startAt:''
 if(d.startAt&&(!/^\d{4}-\d\d-\d\dT/.test(d.startAt)||!Number.isFinite(Date.parse(d.startAt))))throw bad('Choose a valid scheduled start.')
 if(complete&&input.format==='auction'&&(!d.startMode||d.startMode==='scheduled'&&(!d.startAt||Date.parse(d.startAt)<Date.now()+600000)))throw bad('Choose Start now or schedule at least ten minutes ahead.')
 d.package={};for(const key of ['length','width','height','weightOz']){const v=input.package?.[key]??null;if(v!==null&&(typeof v!=='number'||!Number.isFinite(v)||v<=0||v>1000))throw bad('Check package '+key);d.package[key]=v}
 if(complete&&Object.values(d.checks).some(v=>!v))throw bad('Confirm photos, identity, listing copy, attributes and terms before eBay validation.')
 if(complete&&(!d.package.length||!d.package.width||!d.package.weightOz))throw bad('Confirm package dimensions and weight.')
 for(const [key,max]of Object.entries({title:d.marketplace==='ebay'?80:150,description:10000,conditionDescription:1000,shippingProfileId:30,paymentProfileId:30,returnProfileId:30,postalCode:12,location:100,categoryId:20,priceSource:300,copySource:100})){if(typeof input[key]!=='string'||input[key].length>max)throw bad(`Check ${key} (${max} characters maximum).`);d[key]=input[key].trim()}
 if(!d.title||!d.description)throw bad('Enter a title and description.')
 if(!['fixed','auction'].includes(input.format)||d.marketplace==='facebook'&&input.format!=='fixed')throw bad('Choose a supported listing format.')
 d.format=input.format
 if(input.includeStorefront!==undefined){
  if(typeof input.includeStorefront!=='boolean'||input.includeStorefront && (d.format!=='fixed'||d.marketplace!=='ebay'))throw bad('Only Buy It Now can also appear on eetee.cards.')
  d.includeStorefront=input.includeStorefront
 }
 if(input.bestOfferEnabled!==undefined&&typeof input.bestOfferEnabled!=='boolean')throw bad('Choose whether to allow offers.')
 if(d.format==='auction')d.bestOfferEnabled=input.bestOfferEnabled===true
 d.paymentPolicySelection=input.paymentPolicySelection==='manual'||(!input.paymentPolicySelection&&d.paymentProfileId!==defaultPaymentPolicy(d.format).id&&!needsFixedPricePaymentRepair(d))?'manual':'automatic'
 if(needsFixedPricePaymentRepair(d)||d.marketplace==='ebay'&&d.paymentPolicySelection==='automatic'&&input.paymentPolicySelection==='automatic')d.paymentProfileId=defaultPaymentPolicy(d.format).id
 d.duration=Number(input.duration);if(![3,5,7,10].includes(d.duration))throw bad('Choose an auction duration.')
 if(input.price!==null&&(typeof input.price!=='number'||!Number.isFinite(input.price)||input.price<.01||input.price>1000000||Math.abs(input.price*100-Math.round(input.price*100))>.000001))throw bad('Enter a valid dollar price with at most two decimals.')
 d.price=input.price;if(complete&&d.price===null)throw bad('Confirm a price before listing.')
 if(!['4000','2750'].includes(input.conditionId))throw bad('Choose graded or ungraded condition.');d.conditionId=input.conditionId
 if(!input.attributes||typeof input.attributes!=='object'||Array.isArray(input.attributes)||Object.keys(input.attributes).length>40)throw bad('Check item attributes.')
 d.attributes={};for(const [k,v]of Object.entries(input.attributes)){if(!k.trim()||k.length>65||typeof v!=='string'||v.length>250)throw bad('Check attribute names and values.');if(v.trim())d.attributes[k.trim()]=v.trim()}
 if(!Array.isArray(input.conditionDescriptors)||input.conditionDescriptors.length>5)throw bad('Check condition descriptors.')
 d.conditionDescriptors=input.conditionDescriptors.map(v=>{if(!/^\d{4,10}$/.test(v.name)||(!/^\d{4,10}$/.test(v.value||'')&&!/^[\w .-]{1,50}$/.test(v.additionalInfo||'')))throw bad('Enter valid eBay condition descriptor IDs or certification details.');return {name:v.name,...(v.value?{value:v.value}:{additionalInfo:v.additionalInfo})}})
 if(complete&&d.marketplace==='ebay'){for(const k of ['shippingProfileId','paymentProfileId','returnProfileId','categoryId'])if(!/^\d+$/.test(d[k]))throw bad(`Choose ${k}.`);if(!d.postalCode||!d.location)throw bad('Enter item location and postal code.');if(!d.attributes.Sport||!d.attributes['Player/Athlete'])throw bad('Confirm sport and player attributes.');if(!d.conditionDescriptors.length)throw bad('Confirm eBay condition descriptors.');if(d.shippingProfileId==='271539890012'&&d.price>20)throw bad('Use Ground Advantage above $20.');if(d.shippingProfileId==='271539890012'&&d.package.weightOz>3)throw bad('Standard Envelope must not exceed 3 oz.')}
 return d
}
export const xmlEscape=s=>String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]))
export function listingXml(d,{id,pictures,uuid=id,bestOfferEnabled}){
 const tag=(n,v)=>`<${n}>${xmlEscape(v)}</${n}>`,descriptors=d.conditionDescriptors.length?`<ConditionDescriptors>${d.conditionDescriptors.map(c=>`<ConditionDescriptor>${tag('Name',c.name)}${c.value?tag('Value',c.value):tag('AdditionalInfo',c.additionalInfo)}</ConditionDescriptor>`).join('')}</ConditionDescriptors>`:''
 return `<Item>${tag('Title',d.title)}${tag('Description',`<div>${d.description.split('\n').map(p=>`<p>${xmlEscape(p)}</p>`).join('')}</div>`)}<PrimaryCategory>${tag('CategoryID',d.categoryId)}</PrimaryCategory><StartPrice currencyID="USD">${d.price.toFixed(2)}</StartPrice>${tag('ConditionID',d.conditionId)}${tag('ConditionDescription',d.conditionDescription)}${descriptors}<Country>US</Country><Currency>USD</Currency>${tag('Location',d.location)}${tag('PostalCode',d.postalCode)}${tag('ListingDuration',d.format==='auction'?`Days_${d.duration}`:'GTC')}${tag('ListingType',d.format==='auction'?'Chinese':'FixedPriceItem')}<Quantity>1</Quantity>${tag('SKU',`eetee-${id}`)}${d.format==='auction'&&d.startMode==='scheduled'?tag('ScheduleTime',new Date(d.startAt).toISOString()):''}<BestOfferDetails>${tag('BestOfferEnabled',(d.format==='auction'?d.bestOfferEnabled===true:bestOfferEnabled??d.price>2)?'true':'false')}</BestOfferDetails><ShippingPackageDetails><MeasurementUnit>English</MeasurementUnit><PackageLength unit="in">${d.package.length}</PackageLength><PackageWidth unit="in">${d.package.width}</PackageWidth>${d.package.height?'<PackageDepth unit="in">'+d.package.height+'</PackageDepth>':''}<WeightMajor unit="lbs">${Math.floor(d.package.weightOz/16)}</WeightMajor><WeightMinor unit="oz">${d.package.weightOz%16}</WeightMinor></ShippingPackageDetails>${tag('UUID',uuid.replaceAll('-',''))}<PictureDetails>${pictures.map(p=>tag('PictureURL',p)).join('')}</PictureDetails><ItemSpecifics>${Object.entries(d.attributes).map(([k,v])=>`<NameValueList>${tag('Name',k)}${tag('Value',v)}</NameValueList>`).join('')}</ItemSpecifics><SellerProfiles><SellerPaymentProfile>${tag('PaymentProfileID',d.paymentProfileId)}</SellerPaymentProfile><SellerReturnProfile>${tag('ReturnProfileID',d.returnProfileId)}</SellerReturnProfile><SellerShippingProfile>${tag('ShippingProfileID',d.shippingProfileId)}</SellerShippingProfile></SellerProfiles></Item>`
}
