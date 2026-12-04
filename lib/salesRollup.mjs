const regionCodes = {
 'Africa':'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW',
 'Antarctica':'AQ BV HM GS TF',
 'Asia':'AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE IO',
 'Europe':'AX AL AD AT BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB VA',
 'North America':'AI AG AW BS BB BZ BM BQ CA KY CR CU CW DM DO SV GL GD GP GT HT HN JM MQ MX MS NI PA PR BL KN LC MF PM VC SX TT TC US VG VI',
 'Oceania':'AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV UM VU WF',
 'South America':'AR BO BR CL CO EC FK GF GY PY PE SR UY VE'
}
const continents = new Map(Object.entries(regionCodes).flatMap(([region,codes])=>codes.split(' ').map(code=>[code,region])))
export const allContinents = Object.keys(regionCodes)

export const states = [
 ['AK','Alaska',1,1],['ME','Maine',1,12],
 ['VT','Vermont',2,10],['NH','New Hampshire',2,11],['MA','Massachusetts',2,12],
 ['WA','Washington',3,1],['ID','Idaho',3,2],['MT','Montana',3,3],['ND','North Dakota',3,4],['MN','Minnesota',3,5],['WI','Wisconsin',3,6],['MI','Michigan',3,7],['NY','New York',3,10],['RI','Rhode Island',3,11],['CT','Connecticut',3,12],
 ['OR','Oregon',4,1],['NV','Nevada',4,2],['WY','Wyoming',4,3],['SD','South Dakota',4,4],['IA','Iowa',4,5],['IL','Illinois',4,6],['IN','Indiana',4,7],['OH','Ohio',4,8],['PA','Pennsylvania',4,9],['NJ','New Jersey',4,10],
 ['CA','California',5,1],['UT','Utah',5,2],['CO','Colorado',5,3],['NE','Nebraska',5,4],['MO','Missouri',5,5],['KY','Kentucky',5,6],['WV','West Virginia',5,8],['VA','Virginia',5,9],['MD','Maryland',5,10],['DE','Delaware',5,11],
 ['AZ','Arizona',6,2],['NM','New Mexico',6,3],['KS','Kansas',6,4],['AR','Arkansas',6,5],['TN','Tennessee',6,6],['NC','North Carolina',6,9],['SC','South Carolina',6,10],
 ['OK','Oklahoma',7,4],['LA','Louisiana',7,5],['MS','Mississippi',7,6],['AL','Alabama',7,7],['GA','Georgia',7,8],['FL','Florida',8,9],['TX','Texas',8,4],['HI','Hawaii',8,1]
]
const statesByName=new Map(states.flatMap(([code,name])=>[[code,code],[name.toUpperCase(),code]]))

export function stateCode(state){
 return statesByName.get(String(state || '').trim().toUpperCase()) || (String(state||'').trim().toUpperCase()==='DC'?'DC':null)
}

export function lineCardCount(item){
 const units=Math.max(0,Number(item.quantity)||0)
 const title=String(item.title||'')
 const multi=/\b(?:lot|bundle|team set)\b/i.test(title)
 const pack=multi?Number(title.match(/\b(\d{1,3})[- ]+cards?\b/i)?.[1]):0
 return multi ? {cards:Number.isFinite(pack)&&pack>0?pack*units:0,unmeasured:Number.isFinite(pack)&&pack>0?0:units} : {cards:units,unmeasured:0}
}

export function aggregateDestinations(orders){
 const byState={},byCountry={},byContinent={}
 for(const order of orders){
  if(!order.paid||order.canceled||!order.country)continue
  const country=order.country
  byCountry[country]=(byCountry[country]||0)+1
  const continent=continents.get(country)
  if(continent)byContinent[continent]=(byContinent[continent]||0)+1
  const state=country==='US'?stateCode(order.state):null
  if(state)byState[state]=(byState[state]||0)+1
 }
 return {byState,byCountry,byContinent}
}
