import test from 'node:test'
import assert from 'node:assert/strict'
import {serialTerms,singleTitle} from '../lib/singleTitle.mjs'
import {proposedTitle} from '../lib/readyTerms.mjs'
import {generatedDescription,initialListing,listingXml} from '../lib/listingDraft.mjs'
import {titleKey} from '../lib/listingDuplicates.mjs'

const card={year:'2025',brand:'Panini',set:'Panini Select Football',player:'Elic Ayomanor',
 rookie:true,parallel:'Black and Gold Prizm Shock',number:'#123',teams:['Tennessee Titans']}
test('release, player, RC, finish, run, number and team, with Rookie last when it fits',()=>{
 assert.equal(proposedTitle(card),'2025 Panini Select Elic Ayomanor RC Black and Gold Prizm Shock #123 Titans')
 const simple={...card,parallel:'Base',serial:'41/79'}
 assert.equal(singleTitle(simple),'2025 Panini Select Elic Ayomanor RC #/79 #123 Tennessee Titans Rookie')
 assert.equal(singleTitle(simple,64),'2025 Panini Select Elic Ayomanor RC #/79 #123 Tennessee Titans')
 assert.match(singleTitle({...card,set:'National Treasures Collegiate',parallel:'Gold'}),/^Elic Ayomanor 2025 Panini/)
 assert.equal(titleKey(singleTitle(simple)),titleKey('2025 Panini Select Elic Ayomanor RC #/79 #123 Tennessee Titans'))
 assert.notEqual(titleKey('#/79 #123'),titleKey('#79 #123'))
})
test('preserve uncommon stamps and never infer a jersey match from a checklist number',()=>{
 for(const [input,token] of [[{serial:'41/79'},'#/79'],[{serial:'62',printRun:79},'#/79'],[{printRun:79},'#/79'],
  [{serial:'-1/0',printRun:5},'-1/0'],[{serial:'80/79'},'80/79'],[{serial:'01/79',printRun:99},'01/79'],
  [{serial:'81/99',number:'81'},'#/99']]){
  assert.equal(serialTerms(input).token,token)
  assert.deepEqual(serialTerms(input).labels,[])
 }
 assert.match(singleTitle({serial:'01/79'}),/^01\/79 First on Print$/)
 assert.match(singleTitle({serial:'79',printRun:79}),/^79\/79 Bookend$/)
 assert.match(singleTitle({...card,serial:'41/79',jerseyNumber:'41'}),/41\/79 Jersey Match #123/)
 assert.equal(singleTitle({serial:'01/79',jerseyNumber:'1'}),'01/79 Jersey Match First on Print')
 assert.equal(singleTitle({serial:'79/79',jerseyNumber:'79'}),'79/79 Jersey Match Bookend')
})
test('generated eBay copy keeps the exact serial, including in Item Specifics and XML',()=>{
 const metadata={...card,serial:'81/99',player:'Calvin Johnson',jerseyNumber:'81',rookie:false,parallel:'Gold'}
 const d=initialListing({metadata,askingPrice:10})
 assert.equal(d.title,proposedTitle(metadata))
 assert.match(d.title,/81\/99 Jersey Match/)
 assert.ok(generatedDescription(d.description))
 assert.ok(!generatedDescription(d.description+' Minor scratch.'))
 assert.match(listingXml(d,{id:'a',pictures:[]}),/81\/99 Jersey Match/)
 const normal=initialListing({metadata:{...metadata,serial:'41/99'}})
 assert.match(normal.title,/#\/99/)
 assert.equal(normal.attributes['Serial Number'],'41/99')
 assert.equal(normal.attributes['Print Run'],'99')
 assert.doesNotMatch(normal.description,/Jersey Match/)
 const one=initialListing({metadata:{...metadata,serial:'1/1',parallel:'Choice Nebula',graded:true,grader:'CGC',grade:'Authentic'}})
 assert.ok(one.title.length<=80 && one.title.includes('1/1'))
 assert.match(one.description,/1\/1 First on Print Bookend/)
})
