import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import sharp from 'sharp'
import {checkedTitle,proposedTitle,readyFacts,readyBadges,parallelLabel,readyTitle,initialTerms,auctionInstant,nextAuction,termsError,destination,researchedPrice,draftPrice} from '../lib/readyTerms.mjs'
import {intakeQuestions,readyChecks,missingScans} from '../lib/readyChecks.mjs'
import {initialListing,validateListing,listingXml} from '../lib/listingDraft.mjs'
import {matchingPrice,priceKey} from '../lib/readyPricing.mjs'
import {quoteCart} from '../lib/storefrontCart.mjs'
import {listingState} from '../lib/inventoryLookup.mjs'

const card={year:'2025',brand:'Topps',set:'Topps Chrome',player:'Jared Goff',sport:'Football',number:'#221',family:'Base',parallel:'Touchdown Refractor'}
test('Ready presents a full name and only applicable copy attributes',()=>{
 assert.equal(readyTitle(card),'2025 Topps Chrome Touchdown Refractor Jared Goff #221')
 assert.equal(readyTitle({...card,brand:'Topps Chrome',set:'Chrome',family:'Power Players',parallel:'Base'}),'2025 Topps Chrome Power Players Jared Goff #221')
 for(const value of ['Base','Base / no parallel',null,'None','N/A']) assert.equal(parallelLabel(value),'')
 assert.deepEqual(readyBadges(readyFacts({autograph:false,autographed:true,memorabilia:null,relic:true})),[])
 const badges=readyBadges({...readyFacts({rookie:true,autographed:true,relic:true,grade:'10',grader:'PSA',graded:true,printRun:25}),serial:'04'})
 assert.deepEqual(badges.map(b=>b.label),['PSA 10','RC','AUTO','SN','MEM'])
 assert.equal(badges[3].detail,'04/25')
})
test('capture price evidence, existing prices and seller judgment stay separate',()=>{
 assert.equal(researchedPrice({ask:19.99}),null)
 assert.equal(researchedPrice({ask:19.99,basis:'Comparable sales unavailable'}),null)
 assert.equal(researchedPrice({ask:19.99,pricing:{comparables:[{url:'sold',price:18}]}}),19.99)
 assert.equal(researchedPrice({ask:19.99,disposition:'Pricing research',basis:'eBay sold'}),null)
 assert.equal(draftPrice({price:10,priceSource:'Current eetee.cards asking price'},null),null)
 assert.equal(draftPrice({price:15,priceSource:'Your edited asking price'},10),15)
 assert.equal(initialTerms({}).bin,'')
})
test('only a listing decision can enable a destination or a bid',()=>{
 const t=initialTerms({price:3.49})
 assert.equal(t.bin,'3.49')
 assert.equal(destination(t),'both')
 assert.equal(destination({...t,ebay:false}),'site')
 assert.equal(destination({...t,site:false}),'ebay')
 assert.match(termsError({...t,ebay:false,site:false}),/location/)
 assert.match(termsError({...t,bin:'4.993'}),/price/)
 assert.equal(destination({...t,format:'auction',ebay:false}),'auction')
 assert.equal(destination({...t,format:'keep',reason:'collection'}),'collection')
 assert.equal(termsError({...t,format:'keep',bin:''}),'')
 assert.equal(initialTerms({listingTerms:{format:'fixed',includeStorefront:false}}).site,false)
 assert.equal(initialTerms({listingTerms:{format:'auction',price:3,bestOfferEnabled:false}}).offers,false)
})
test('Eastern 9pm, DST, offer and bid defaults survive draft and eBay XML validation',()=>{
 const now=Date.parse('2026-12-18T01:48:00Z')
 const t=initialTerms({},now)
 assert.equal(t.startAt,'2026-12-17T21:00')
 assert.equal(nextAuction(now+3*60000),'2026-12-18T21:00')
 assert.equal(auctionInstant('2027-06-19T21:00'),'2027-06-20T01:00:00.000Z')
 assert.equal(auctionInstant('2027-03-14T02:30'),null)
 assert.equal(auctionInstant('2027-11-07T01:30'),null)
 assert.equal(auctionInstant('2027-02-30T17:30'),null)
 assert.equal(termsError({...t,format:'auction'},now),'')
 assert.match(termsError({...t,format:'auction'},now+3*60000),/10 minutes/)
 const data={...initialListing({metadata:card}),format:'auction',price:+t.bid,duration:t.duration,startMode:t.startMode,startAt:auctionInstant(t.startAt),bestOfferEnabled:t.offers}
 assert.throws(()=>validateListing({...data,includeStorefront:true}),/Buy It Now/)
 const xml=listingXml(validateListing(data),{id:'card',pictures:[],bestOfferEnabled:false})
 for(const s of ['2026-12-18T02:00:00.000Z','Days_7','>0.99<','<BestOfferEnabled>true'])assert.ok(xml.includes(s))
})
test('no price is Ready, unresolved facts and image exceptions are Flagged',()=>{
 assert.equal(readyChecks(card,null).required,false)
 assert.deepEqual(readyChecks(card,null,{suggested:true}).fields,['parallel'])
 assert.equal(readyChecks(card,null,{small:['front']}).required,true)
 assert.equal(readyChecks({...card,graded:true},{}).required,true)
 assert.equal(readyChecks({...card,year:'2006'},{}).condition,true)
 assert.equal(readyChecks({...card,year:'2006'},{conditionId:'4000',conditionDescriptors:[{value:'400010'}]}).required,false)
 assert.deepEqual(missingScans('x',null,{x:['front','back']},new Map([['x:front',{}]]),{corrected:new Set()}),['back'])
})
test('small catalog photo list matches the actual catalog',async()=>{
 const json=async path=>JSON.parse(await readFile(new URL('../'+path,import.meta.url)))
 const expected={}
 for(const c of (await json('data/individual-cards.json')).cards.filter(c=>c.priceCents>500)){
  for(const side of ['front','back']){
   const m=await sharp(await readFile(new URL('../public'+c[side],import.meta.url))).metadata()
   if(Math.max(m.width,m.height)<500)(expected[c.id]??=[]).push(side)
  }
 }
 assert.deepEqual(await json('lib/smallCatalogPhotos.json'),expected)
})
test('BIN at a bin price stays full price, dual listings cannot be bought through Stripe',()=>{
 const c={id:'a',priceCents:100,readySingle:true}
 assert.equal(quoteCart({cards:[c],bundles:[]},{cards:['a']}).totalCents,100)
 assert.throws(()=>quoteCart({cards:[{...c,ebayItem:'123'}],bundles:[]},{cards:['a']}),/available/)
 assert.equal(listingState({ownership:'owned',decision:{kind:'site'}}).key,'listed')
 assert.equal(listingState({ownership:'owned',decision:{kind:'hold'},singles:new Set(['a']),publicId:'a'}).key,'not_listed')
 assert.equal(listingState({ownership:'sold',decision:{kind:'site'}}).key,'sold')
})

test('the proposed eBay title always fits and leaves personal wording up to the seller',()=>{
 assert.equal(proposedTitle({...card,teams:['Detroit Lions']}),readyTitle(card)+' Detroit Lions')
 assert.ok(proposedTitle({...card,family:'A'.repeat(100),parallel:'B'.repeat(100)}).endsWith('Jared Goff #221'))
 assert.equal(checkedTitle('x'.repeat(80)),'x'.repeat(80))
 for(const invalid of ['','x'.repeat(81),'a\nb'])assert.throws(()=>checkedTitle(invalid))
})
test('current unresolved intake questions follow a copy until answered',()=>{
 const c={id:'id',...card,images:{front:'f',back:'b'}}
 const stamp=JSON.stringify([c.player,c.season,c.brand,c.set,c.number,c.parallel,c.serial,c.images])
 const open={evidence:new Map([[c.id,{stamp,confirmed:0,questions:'[{"field":"rookie"}]'}]])}
 assert.deepEqual(intakeQuestions(c,{},open),['parallel','rookie'])
 assert.deepEqual(intakeQuestions(c,{parallel:'',rookie:false},open),[])
 assert.deepEqual(intakeQuestions({...c,number:'24'},{},open),[])
})

test('fresh research keeps sold, active, date, finish, grade, serial and outlier evidence separate',()=>{
 const now=Date.parse('2026-12-17'),title=readyTitle(card)
 const sold=[5,7].map((price,i)=>({source:'sold',price,title,date:'2026-12-15',url:'https://www.ebay.com/itm/'+i}))
 assert.equal(matchingPrice(card,sold,now).ask,5.99)
 assert.equal(matchingPrice(card,sold,now+100*86400000),null)
 assert.equal(matchingPrice(card,[sold[0],sold[0]],now),null)
 assert.equal(matchingPrice(card,sold.map(item=>({...item,source:'active'})),now),null)
 assert.equal(matchingPrice(card,[sold[0],{...sold[1],price:700}],now),null)
 for(const extra of [' Blue',' PSA 10',' Auto',' Lot',' /25',' Patch']){
  assert.equal(matchingPrice(card,[sold[0],{...sold[1],title:title+extra}],now),null)
 }
 assert.notEqual(priceKey(card),priceKey({...card,parallel:'Refractor'}))
 assert.equal(priceKey(card),priceKey({...card,title:'COLOR MATCH',price:18}))
})

test('Team Lots uses $1 unless an owner sets the list price and never needs a selling location',async()=>{
 const {lotTeam,lotAmount}=await import('../lib/teamLotTerms.mjs')
 const t={...initialTerms({price:4.99}),format:'teamlot',ebay:false,site:false}
 assert.equal(destination(t),'teamlot')
 assert.equal(termsError(t),'')
 assert.equal(t.lot,'1.00')
 assert.equal(lotAmount({...t,lot:''}),'1.00')
 assert.equal(initialTerms({listingTerms:{ownerPrice:1.99}}).lot,'1.99')
 assert.match(termsError({...t,lot:'0'}),/price/)
 assert.match(termsError({...t,lot:'3.456'}),/price/)
 assert.equal(lotTeam({sport:'Football',teams:['Houston Oilers']},'',[]),'Tennessee Titans')
 assert.equal(lotTeam({sport:'football',teams:['Michigan (college)']},'RC Michigan Carolina Panthers',['Carolina Panthers']),'Carolina Panthers')
 assert.equal(lotTeam({sport:'Baseball',teams:['Cardinals']},'',[]),'Cardinals')
})
