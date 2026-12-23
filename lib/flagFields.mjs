import {isFrozenFractor,frozenStamp,frozenRun,checkedFrozenFacts} from './frozenFractor.mjs'
// This module is shared by the form and the write path. The client cannot pick
// which questions are required or declare an unrelated review complete.
export const labels = {
  parallel:'Parallel', player:'Player / subject', number:'Card number', teams:'Team',
  year:'Season', brand:'Manufacturer', set:'Set', sport:'Sport', family:'Insert / subset',
  serial:'Serial number', printRun:'Print run', jerseyNumber:'Jersey number on card (optional)', rookie:'Rookie', autograph:'Autographed',
  memorabilia:'Memorabilia', graded:'Graded', grader:'Grading company', grade:'Grade',
  condition:'Condition', league:'League',
}
export const flags = ['autograph','memorabilia','graded','rookie']
const core = ['player','number','year','brand','set']
const identification = ['player','number','teams','year','brand','set','sport','family','parallel']
const norm = value => String(value ?? '').toLowerCase().replace(/[®™]/g,'').replace(/[^a-z0-9]+/g,' ').trim()
const releaseKey = value => norm(value).replace(/\bpanini (?=donruss\b)/,'')
  .replace(/\bchrome update baseball$/, 'chrome update series baseball')
  .replace(/^(\d{4}) 20(\d{2}) /,'$1 $2 ')
export function finishIndex(catalog) {
  const index=new Map()
  for(const [release,entry] of Object.entries(catalog)){
    const families=new Map()
    for(const [family,names] of Object.entries(entry.families||{})){
      const item={source:entry.source,url:entry.url,names,release:release+' · '+family}
      families.set(norm(family),item)
      // Some scans used the insert title as Set and the product as Manufacturer.
      // Whitelist only insert names present in this season's pack odds.
      if(release==='2026 Topps Chrome Football') index.set(releaseKey('2026 Topps Chrome '+family+' Football'),item)
      if(release==='2026 Topps Chrome Update Series Baseball' && family==='Autumn Ascensions'){
        families.set('autumn ascension',item)
        for(const title of [family,'Autumn Ascension']) index.set(releaseKey('2026 Topps Chrome '+title+' Baseball'),item)
      }
    }
    index.set(releaseKey(release),{...entry,release,families})
  }
  return index
}
export function finishList(index, values) {
  const {year,brand,set,sport} = values
  if (!year || !set || !sport) return null
  const season = releaseKey(year+' season').replace(/ season$/,'')
  const maker = norm(brand), game = norm(sport).replace(/^american football$/,'football')
  let product = releaseKey(set)
  if(product.startsWith(season+' ')) product=product.slice(season.length+1)
  if(product.endsWith(' '+game)) product=product.slice(0,-game.length-1)
  if(maker.endsWith(' '+product)) product=maker
  if(maker && product !== maker && !product.startsWith(maker+' ')) product=maker+' '+product
  const list=index.get(releaseKey([year,product,game].join(' ')))
  return list?.families?.get(norm(values.family)) || list || null
}
export const isBase = name => /^(base|no parallel|none|base card|standard|base no parallel)$/i.test(norm(name))
const finishKey = name => norm(name).replace(/ray wave/g,'raywave').replace(/x fractor refractor$/, 'x fractor')
export function matchingFinish(list, value) {
  if (!value) return ''
  if (isBase(value)) return 'Base'
  return list?.names.find(name=>finishKey(name)===finishKey(value)) || ''
}

const clean = value => /^(unknown|uncertain|unidentified card|n\/a|null|none|\?)$/i.test(String(value).trim()) ? '' : String(value??'').trim()
export function flagValues(review, copy, edit={}) {
  const id = review.identity || {}
  const values = {}
  for (const key of Object.keys(labels)) {
    const alias = {year:'season',autograph:'autographed',memorabilia:'relic'}[key] || key
    const raw = Object.hasOwn(edit,key) ? edit[key] : copy[key] ?? copy[alias] ?? id[alias] ?? review[key]
    values[key] = flags.includes(key) ? typeof raw==='boolean' ? (raw?'yes':'no') : '' : clean(raw)
  }
  values.player ||= clean(review.player) || clean(id.player) || clean(id.backPlayer) || clean(id.frontPlayer)
  values.number ||= clean(review.number) || clean(id.number)
  values.teams = Array.isArray(edit.teams) ? edit.teams.join(' / ') :
    (Array.isArray(copy.teams) ? copy.teams.join(' / ') : clean(copy.teams)) || clean(id.team) || clean(copy.team)
  // Identification preserves the candidate even when the inventory finish
  // was intentionally left blank. Never infer Base from a missing value.
  values.parallel = Object.hasOwn(edit,'parallel') ? edit.parallel || 'Base' :
    clean(copy.parallel) || clean(id.parallel) || clean(review.parallel) || clean(review.finishCandidate)
    || (id.finish==='base'||isBase(copy.parallel)?'Base':'')
  if(isFrozenFractor(values.parallel)){
    values.serial=frozenStamp(values.serial)||values.serial
    values.printRun=String(frozenRun)
    return values
  }
  const stamp=values.serial.match(/^#?(\d+)\s*\/\s*(\d+)$/)
  if (stamp) {
    values.serial=stamp[1]
    values.printRun ||= stamp[2]
  }
  return values
}

const quality = /unreadable|obscured|cut off|severe (?:blur|glare)|damaged|missing (?:a |the )?(?:edge|corner)|photo quality|cropped edge|retake/i
const pairing = /front and back|front.back match|mismatch|pairing/i
export function flagQuestions(review, values) {
  const issue = review.issue || ''
  const id = review.identity || {}
  const fields = new Set()
  const add = (...names) => names.forEach(name=>fields.add(name))
  const pair = pairing.test(issue) || id.pair===false
  const photo = quality.test(issue) || quality.test(id.observedIssue||'')
  if (isFrozenFractor(values.parallel) || frozenStamp(values.serial)) add('parallel','serial','printRun')
  if (/parallel|finish|refractor/i.test(issue) || id.finish==='uncertain') add('parallel')
  if (pair || /checklist|release and card number|identity|identify|identification/i.test(issue)) add(...identification)
  if (/player|subject|athlete/i.test(issue)) add('player')
  if (/card (?:number|#)/i.test(issue)) add('number')
  if (/\bteam\b/i.test(issue)) add('teams')
  if (/season|year/i.test(issue)) add('year')
  if (/manufacturer|brand/i.test(issue)) add('brand')
  if (/\bset\b/i.test(issue)) add('set')
  if (/insert|subset/i.test(issue)) add('family')
  if (/rookie/i.test(issue)) add('rookie')
  if (/condition/i.test(issue)) add('condition')
  if (/league/i.test(issue)) add('league')
  if (/sport/i.test(issue)) add('sport')
  if (/serial|stamped|print run/i.test(issue) || values.serial) add('serial','printRun')
  if (/autograph|signature/i.test(issue)) add('autograph')
  if (/memorabilia|relic/i.test(issue)) add('memorabilia')
  if (/grad(?:e|ing)/i.test(issue)) add('graded')
  for(const key of ['autograph','memorabilia','graded']) if(values[key]==='yes') add(key)
  if (!fields.size && !photo) add(...identification)
  for (const key of core) if (!values[key]) add(key)
  return {fields:[...fields], pair, photo}
}
export function validateAnswers(values, questions, checks) {
  const bad = message => { throw Object.assign(Error(message),{status:400}) }
  if (questions.pair && checks?.pair!==true) bad('Check that both photos belong to this card.')
  for (const key of Object.keys(labels)) {
    const value = values[key]
    if (typeof value!=='string' || value.length>180 || /[\u0000-\u001f]/.test(value)) bad('Check '+labels[key]+'.')
    if (flags.includes(key) && !['','yes','no'].includes(value)) bad('Check '+labels[key]+'.')
  }
  for(const key of core) if (!clean(values[key])) bad('Enter '+labels[key].toLowerCase()+'.')
  if (!/^(?:19|20)\d\d(?:[-–/]\d{2,4})?$/.test(values.year)) bad('Use a season such as 2026 or 2025-26.')
  if (questions.fields.includes('parallel') && !clean(values.parallel) && !isBase(values.parallel)) bad('Choose a parallel or Base.')
  if (values.graded==='yes' && (!values.grader || !values.grade)) bad('Enter the grading company and grade.')
  for (const key of flags) {
    if (questions.fields.includes(key) && !values[key]) bad('Confirm '+labels[key].toLowerCase()+' status.')
  }
  if (questions.fields.includes('teams') && /\bteam\b/i.test(questions.issue||'') && !values.teams) bad('Enter the team.')
  if (values.teams.split(/\s+\/\s+/).some(t=>t.length>100) || values.teams.split(/\s+\/\s+/).length>6) bad('Check the team names.')
  if (values.jerseyNumber && !/^\d{1,3}$/.test(values.jerseyNumber)) bad('Check the jersey number.')
  if (isFrozenFractor(values.parallel)) {
    checkedFrozenFacts(values.serial,values.printRun)
    return
  }
  if (values.printRun && (!/^\d{1,8}$/.test(values.printRun) || +values.printRun<1)) bad('Enter a positive print run.')
  if (values.serial && (!/^\d{1,8}$/.test(values.serial) || +values.serial<1 || !values.printRun || +values.serial>+values.printRun)) bad('Check the stamped number and print run. Enter them separately.')
}

export function cardFacts(values, keys) {
  const facts = {}
  for (const key of keys) {
    const value=values[key]
    if (key==='teams') facts.teams=value.split(/\s+\/\s+/).map(t=>t.trim()).filter(Boolean)
    else if (key==='printRun') facts.printRun=value?Number(value):null
    else if (key==='parallel') facts.parallel=isBase(value)?'':value
    else if (flags.includes(key)) facts[key]=value?value==='yes':null
    else facts[key]=value
  }
  return facts
}
