// Keep the public route list independent of the card catalog and inventory.
export const divisions = {
  'NFC North': [
    ['Chicago Bears','#a13613'],['Detroit Lions','#005680'],['Green Bay Packers','#174338'],['Minnesota Vikings','#522b83'],
  ],
  'NFC East': [
    ['Dallas Cowboys','#184171'],['New York Giants','#103b81'],['Philadelphia Eagles','#006269'],['Washington Commanders','#742436'],
  ],
  'NFC South': [
    ['Atlanta Falcons','#8a1936'],['Carolina Panthers','#005d89'],['New Orleans Saints','#715938'],['Tampa Bay Buccaneers','#a11e27'],
  ],
  'NFC West': [
    ['Arizona Cardinals','#812041'],['Los Angeles Rams','#12479a'],['San Francisco 49ers','#78192c'],['Seattle Seahawks','#21496a'],
  ],
  'AFC North': [
    ['Baltimore Ravens','#422578'],['Cincinnati Bengals','#963412'],['Cleveland Browns','#81391c'],['Pittsburgh Steelers','#725012'],
  ],
  'AFC East': [
    ['Buffalo Bills','#153f8e'],['Miami Dolphins','#006469'],['New England Patriots','#284675'],['New York Jets','#125443'],
  ],
  'AFC South': [
    ['Houston Texans','#254567'],['Indianapolis Colts','#164b80'],['Jacksonville Jaguars','#005b65'],['Tennessee Titans','#225487'],
  ],
  'AFC West': [
    ['Denver Broncos','#963913'],['Kansas City Chiefs','#9b182e'],['Las Vegas Raiders','#424852'],['Los Angeles Chargers','#005f90'],
  ],
}
export const teamSlug = name => name.split(' ').at(-1).toLowerCase()
export const teamLogo = name => '/team-logos/'+name.toLowerCase().replaceAll(' ','-')+'.png'
export const nfl = new Map(Object.values(divisions).flat().map(([name,color])=>[teamSlug(name),{name,color}]))
export const isNflPath = path => path === '/nfl' || nfl.has(path.slice(1))
