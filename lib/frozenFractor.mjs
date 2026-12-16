// The /0 is printed on the card. It is not the size of the edition.
// https://ripped.topps.com/whats-2024-topps-chrome-baseball-frozenfractors/
export const frozenStamps = Object.freeze(['-1/0','-2/0','-3/0','-4/0','-5/0'])
export const frozenRun = frozenStamps.length
export const isFrozenFractor = name => /^frozen[ -]?fractors?$/i.test(String(name || '').trim())

// Do not reconstruct a missing minus sign from a positive serial (e.g. 5/5).
export function frozenStamp(serial) {
  const stamp = String(serial ?? '').trim().replace(/^#\s*/,'')
    .replace(/^[−–‐‑]/,'-').replace(/^-\s*/, '-').replace(/\s*\/\s*/, '/')
  return frozenStamps.includes(stamp) ? stamp : ''
}

export function checkedFrozenFacts(serial, printRun) {
  const stamp = frozenStamp(serial)
  if (!stamp) throw Object.assign(Error('Choose the stamp printed on this FrozenFractor, from -1/0 through -5/0.'),{status:400})
  if (![null,undefined,'',0,'0',frozenRun,String(frozenRun)].includes(printRun))
    throw Object.assign(Error('The FrozenFractor print run is 5. The /0 is part of the stamp.'),{status:400})
  return {serial:stamp,printRun:frozenRun}
}
