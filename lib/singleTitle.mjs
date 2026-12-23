// Display rules only. The copy's actual stamp and run stay in inventory and Item Specifics.
const clean = v => String(v ?? '').trim().replace(/\s+/g,' ')
const join = (...parts) => parts.filter(Boolean).join(' ')
const yes = v => v === true || /^yes$/i.test(clean(v))
const detail = v => /^(base( card| set)?|standard|none|n\/?a|unknown|uncertain|(?:base\s*\/\s*|standard\s*\/\s*)?no parallel|not applicable)$/i.test(clean(v)) ? '' : clean(v)

export function serialTerms(card) {
  const raw=clean(card.serial).replace(/\s*\/\s*/g,'/')
  const run=clean(card.printRun ?? card.print_run).replace(/^#?\/\s*/,'')
  const parsed=raw.match(/^#?\s*(\d{0,8})(?:\/(\d{1,8}))?$/)
  const unchanged={token:raw,exact:raw,labels:[]}
  // Preserve unusual stamps (including -1/0), partial and conflicting evidence.
  if(!parsed || (run && !/^\d{1,8}$/.test(run)))return unchanged
  const [,copy,printed]=parsed
  const total=printed||run
  if(!+total || (printed && run && +printed!==+run) || (copy && (+copy<1||+copy>+total)))return unchanged
  const exact=copy ? copy+'/'+total : ''
  const labels=[]
  const jersey=clean(card.jerseyNumber ?? card.jersey_number).replace(/^#\s*/,'')
  if(copy && /^\d{1,3}$/.test(jersey) && +jersey===+copy)labels.push('Jersey Match')
  if(+copy===1)labels.push('First on Print')
  if(+copy===+total)labels.push('Bookend')
  return {token:labels.length?exact:'#/'+total,exact,labels}
}

export function serialDescription(card) {
  const {exact,labels}=serialTerms(card)
  return labels.length ? join(exact,...labels) : ''
}

// Merge repeated prefixes such as "Topps" + "Topps Chrome".
function merge(...parts) {
  const words=[]
  for(const part of parts.filter(Boolean)){
    const next=part.split(' ')
    let n=Math.min(words.length,next.length)
    while(n && words.slice(-n).join(' ').toLowerCase()!==next.slice(0,n).join(' ').toLowerCase())n--
    words.push(...next.slice(n))
  }
  return words.join(' ')
}

export function singleTitle(card,limit=80) {
  const year=clean(card.year ?? card.season)
  const player=clean(card.player)
  const brand=clean(card.brand).replace(/^Panini America$/i,'Panini')
  let set=clean(card.set).replace(/^Panini America /i,'Panini ')
  if(year && set.startsWith(year+' '))set=set.slice(year.length+1)
  set=set.replace(/ (football|basketball|baseball|hockey)$/i,'')
  const release=merge(brand,set)
  const family=detail(card.family).replace(/^Base /i,'')
  // Some older rows put the insert itself in Set with the product in Brand.
  const product=brand && family && family.toLowerCase()===set.toLowerCase()?brand:release
  const subset=product.toLowerCase().endsWith(' '+family.toLowerCase())? '':family
  const parallel=detail(card.parallel)
  const traits=merge(subset,parallel)
  const number=clean(card.number).replace(/^#\s*/,'')
  const rookie=yes(card.rookie)
  const features=join(
    yes(card.autograph ?? card.autographed) && !/\b(auto|autographs?)\b/i.test(traits) && 'Auto',
    yes(card.memorabilia ?? card.relic) && !/\b(patch|relic|memorabilia)\b/i.test(traits) && 'MEM',
    yes(card.graded) && card.grader && card.grade && join(clean(card.grader),clean(card.grade)),
    yes(card.firstBowman) && !/1st Bowman/i.test(traits) && '1st Bowman',
    yes(card.dieCut) && !/die[ -]?cut/i.test(traits) && 'Die Cut')
  const {token,labels}=serialTerms(card)
  const team=clean(card.teams?.[0])
  const shortTeam=/college|ncaa/i.test(card.league||'') ? clean(card.school) : team.split(' ').at(-1)
  const compact=brand && product.toLowerCase().startsWith(brand.toLowerCase()+' ')?product.slice(brand.length+1):product
  const mandatory=labels.filter(l=>l==='Jersey Match')
  const versions=[[product,traits],[compact,traits]]
  const shorter=traits.replace(/ and /ig,' & ')
  if(shorter!==traits)versions.push([compact,shorter])
  if(parallel && subset)versions.push([compact,parallel],[compact,subset])
  // Keep the identifying finish before dropping it for a long product name.
  if(traits)versions.push(['',traits],['',parallel])
  versions.push([compact,''],['',''])
  // Try a shorter release with the full insert/finish before losing a print label.
  const choices=[]
  for(const phrases of [labels,mandatory]) {
    for(const [name,desc] of versions.slice(0,2))choices.push([name,desc,phrases])
    if(labels.length===mandatory.length)break
  }
  for(const [name,desc] of versions.slice(2))choices.push([name,desc,labels],[name,desc,mandatory])
  for(const [name,desc,phrases] of choices){
    const heading=join(year,name,player)
    const start=heading.length>40 ? join(player,year,name) : heading
    const rc=rookie && !/\bRC\b/i.test(start)?'RC':''
    const base=join(start,rc,desc,features,token)
    // Keep the exact stamp even when secondary copy labels must go in the description.
    const core=join(base,...phrases,number && '#'+number)
    if(core.length>limit)continue
    const suffix=[team,shortTeam].find(t=>t && join(core,t).length<=limit)
    const title=join(core,suffix)
    const extra=join(title,'Rookie')
    return Number.isFinite(limit) && rookie && (!team||suffix) && !/\bRookie\b/i.test(title) && extra.length<=limit ? extra : title
  }
  // Pathologically long data. Keep the stamp and number intact and trim only the name.
  const tail=join(token,...mandatory,number && '#'+number)
  if(tail.length>=limit)return player.slice(0,limit).trim()
  return join(player.slice(0,limit-tail.length-1).trim(),tail)
}
