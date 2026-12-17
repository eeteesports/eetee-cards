import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {selectOffers,team} from '../lib/ninersOffers.mjs'

const row = (id,extra={},fields={}) => ({copy_id:'scan-'+id,
  data:JSON.stringify({publicId:id,player:'Test',teams:[team],ownership:'owned',...extra}),...fields})
const select = (rows,opts={}) => selectOffers({rows,catalog:[],bundles:[],listings:[],reservations:{bundles:[]},
  locks:new Map(),reviews:new Map(),evidence:new Map(),...opts})
const active = {id:'123456789',format:'Buy It Now',price:25,currency:'USD'}
const ready = (id,price,format='fixed') => row(id,{},{
  draft:JSON.stringify({price,format,priceSource:'Buy It Now price confirmed in Ready'}),status:'draft',
})

test('Ready fixed prices appear before publication in descending order. Exclude bids and estimates',()=>{
  const result = select([ready('a',3.99),ready('b',11),ready('c',99,'auction'),row('d'),row('e',{teams:['Other']})],
    {reviews:new Map([['scan-d',{disposition:'Single',ask:12}]]),catalog:[{id:'a',priceCents:100},{id:'e',priceCents:200}]})
  assert.deepEqual(result.singles.map(c=>[c.id,c.cents,c.ebay]),[['b',1100,undefined],['a',399,undefined]])
})
test('Do not offer unavailable, disputed, edited-away or bundled copies',()=>{
  const rows = [{ownership:'traded'},{collection:'PC'},{listingType:'Bundle'},{disposition:'Hold'},{marketplaceStatus:'scheduled'}]
    .map((c,i)=>row(String(i),{...c,askingPrice:2}))
  rows.push(row('x',{askingPrice:2},{edits:'{"teams":["Other"]}'}),ready('locked',5),ready('sold',10),
    ready('pending',8),{...ready('ended',4),status:'ended'},ready('flagged',4))
  assert.deepEqual(select(rows,{locks:new Map([['scan-locked','held']]),evidence:new Map([['sold',{state:'sold'}]]),
    reviews:new Map([['scan-pending',{issue:'identity'}],['scan-flagged',{disposition:'Bundle'}]])}).singles,[])
})
test('Exact active SKUs supply live prices and a relisted lot must still have all its members',()=>{
  const id='san-francisco-49ers-01'
  const opts={bundles:[{team,id,cards:[{id:'a',player:'A'},{id:'b',player:'B'}]}],reservations:{bundles:[id]},
    listings:[{...active,sku:'ET-TL-'+id},{...active,id:'4321',price:4.99,sku:'ET-scan-c'}]}
  const rows=[row('a',{askingPrice:1}),row('b'),row('c')]
  assert.equal(select(rows,opts).bundles[0].cents,2500)
  assert.deepEqual(select(rows,opts).singles.map(c=>[c.id,c.ebay,c.cents]),[['c','4321',499]])
  assert.equal(select(rows.slice(1),opts).bundles.length,0)
  assert.equal(select(rows,{...opts,listings:[]}).bundles.length,0)
})
test('Lot four has forty exclusive copies with both photos',()=>{
  const data=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url)))
  const lots=data('team-bundles').bundles
  const fourth=lots.find(b=>b.id==='san-francisco-49ers-04')
  const others=new Set([...lots.filter(b=>b!==fourth).flatMap(b=>b.cards),...data('bin-cards').cards,...data('individual-cards').cards].map(c=>c.id))
  assert.equal(fourth.cards.length,40)
  assert.equal(new Set(fourth.cards.map(c=>c.id)).size,40)
  for(const card of fourth.cards) {
    assert.ok(!others.has(card.id))
    for(const side of ['front','back']) assert.equal(card[side],'/team-bundles/'+card.id+'-'+side+'.webp')
  }
})

import {nfl,teamSlug,teamLogo,isNflPath} from '../lib/nflTeams.mjs'
import {existsSync} from 'node:fs'

test('All 32 NFL pages map to the correct team and logo',()=>{
  const data = JSON.parse(readFileSync(new URL('../data/team-bundles.json',import.meta.url)))
  assert.equal(nfl.size,32)
  for(const name of data.teams){
    assert.equal(nfl.get(teamSlug(name)).name,name)
    assert.ok(isNflPath('/'+teamSlug(name)))
    assert.ok(existsSync(new URL('../public'+teamLogo(name),import.meta.url)))
  }
  for(const path of ['/shop','/bears-cards','/constructor','/api']) assert.ok(!isNflPath(path))
})
test('Use franchise history while keeping other sports and expired lots out',()=>{
  const team='Los Angeles Chargers',id='los-angeles-chargers-01'
  const opts={team,bundles:[{id,team,price:20,cards:[{id:'a',player:'Dan Fouts'}]}]}
  const rows=[row('a',{teams:['San Diego Chargers']}),row('b',{teams:['San Diego Chargers'],askingPrice:5})]
  assert.equal(select(rows,opts).bundles.length,0)
  const live=select(rows,{...opts,listings:[{...active,sku:'ET-TL-'+id}]})
  assert.equal(live.bundles.length,1)
  assert.equal(live.singles[0].id,'b')
  const other=select([row('c',{teams:['St. Louis Cardinals'],sport:'Baseball',askingPrice:9})],
    {team:'Arizona Cardinals',listings:[{...active,format:'Auction',title:'St. Louis Cardinals baseball'}]})
  assert.deepEqual(other.singles,[])
  assert.deepEqual(other.auctions,[])
})
test('An identical scan stays in the lot while an independently scanned copy can appear separately',()=>{
  const team='Chicago Bears',id='chicago-bears-01',member='83252079f86dfec5'
  const copy={player:'Rome Odunze',number:'32',teams:[team],askingPrice:4}
  const live=select([row(member,copy),row('second-copy',copy)],{team,
    bundles:[{team,id,cards:[{id:member,player:copy.player}]}],
    listings:[{...active,sku:'ET-TL-'+id},{...active,id:'920164375238',sku:'ET-scan-'+member}]})
  assert.equal(live.bundles[0].cards[0].id,member)
  assert.deepEqual(live.singles.map(c=>c.id),['second-copy'])
})
test('Show a multi-quantity listing once, only while active',()=>{
  const team='Las Vegas Raiders',listings=[{...active,id:'920156604277',sku:'ET-G-test',title:'Jack Bech'}]
  assert.equal(select([],{team,listings}).singles.length,1)
  assert.equal(select([],{team}).singles.length,0)
})
