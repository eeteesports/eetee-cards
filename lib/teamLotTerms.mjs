// Match the franchise keys in scripts/curate-team-bundles.py. The printed
// team remains part of the card identity, independently of the lot pool.
const franchises={
 'Houston Oilers':'Tennessee Titans','Washington Redskins':'Washington Commanders',
 'St. Louis Rams':'Los Angeles Rams','Oakland Raiders':'Las Vegas Raiders',
 'Los Angeles Raiders':'Las Vegas Raiders','San Diego Chargers':'Los Angeles Chargers',
 'Baltimore Colts':'Indianapolis Colts','Phoenix Cardinals':'Arizona Cardinals',
 'Cardinals':'Arizona Cardinals','Chargers':'Los Angeles Chargers','Buffalo':'Buffalo Bills'
}
export function lotTeam(card,title,proTeams){
 const teams=[...new Set((card.teams||[]).flatMap(t=>t.split('/')).map(t=>t.trim()).filter(Boolean))]
 if(teams.length!==1||/^(unknown|uncertain|\?)$/i.test(teams[0]))return ''
 const team=teams[0]
 if(!/football/i.test(card.sport||''))return team
 if(/college|ncaa/i.test(team+' '+(card.league||''))){
  const named=proTeams.filter(t=>String(title).toLowerCase().includes(t.toLowerCase()))
  if(named.length===1)return named[0]
 }
 return franchises[team]||team
}
export function lotAmount(terms){
 return terms.lot==null||String(terms.lot).trim()===''?'1.00':String(terms.lot).trim()
}
