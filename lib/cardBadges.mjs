import {isFrozenFractor,frozenStamp,frozenRun} from './frozenFractor.mjs'
export function cardBadges(card) {
  const badges = []
  if (card.graded && card.grader && card.grade) {
    badges.push({label: `${card.grader} ${card.grade}`, title: `${card.grader} grade ${card.grade}`})
  }
  if (card.rookie === true || card.rookie === 'Yes') badges.push({label: 'RC', title: 'Rookie card'})
  if (card.autograph === true || card.autographed === 'Yes') badges.push({label: 'AUTO', title: 'Autograph card'})
  const serial = String(card.serial || card.serial_number || '').trim()
  const frozen = isFrozenFractor(card.parallel) && frozenStamp(serial)
  if (frozen) {
    badges.push({label: 'SN '+frozen, title: 'Stamped '+frozen+' · '+frozenRun+' copies'})
    return badges
  }
  const match = serial.match(/^(?:\d+)?\s*\/\s*(\d+)$/)
  const printRun = Number(card.printRun ?? card.print_run ?? match?.[1])
  if ((match || Number.isInteger(printRun)) && printRun > 0) {
    badges.push({label: `SN /${printRun}`, title: `Serial numbered; print run of ${printRun}`})
  } else if (/^\d+$/.test(serial)) {
    badges.push({label: 'SN', title: 'Serial numbered; print run not recorded'})
  }
  return badges
}
