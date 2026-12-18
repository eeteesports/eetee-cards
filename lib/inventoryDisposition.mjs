import {createHash} from 'node:crypto'

const fail = (message, status = 409) => Object.assign(new Error(message), {status})

// Bind an undo to the gift shown on screen, even if the same copy is gifted again.
export function giftVersion(lock) {
  if (lock?.status !== 'gifted' || !lock.order_id?.startsWith('owner-inventory:')) return null
  return createHash('sha256').update(lock.order_id).digest('hex')
}

async function restoreGift(tx, publicId, version, lock, card, bundleCopyIds, singles) {
  if (!version || version !== giftVersion(lock) || card.ownership !== 'owned' ||
      (card.publicId && card.publicId !== publicId) ||
      ['sold','gifted','traded','removed','reserved'].includes(card.marketplaceStatus)) {
    throw fail('This gift has changed or cannot be reversed here. Refresh inventory.')
  }
  if (bundleCopyIds.has(publicId) || singles.has(publicId)) {
    throw fail('This copy belongs to a public listing or bundle. Check its assignment first.')
  }
  const tables = new Set((await tx.execute("SELECT name FROM sqlite_master WHERE name IN ('ready_decisions','marketplace_listing_drafts')")).rows.map(r => r.name))
  if (tables.has('ready_decisions')) {
    const choice = (await tx.execute({sql:'SELECT kind FROM ready_decisions WHERE card_id=?',args:[publicId]})).rows[0]
    if (choice && !['collection','hold','reopened'].includes(choice.kind)) {
      throw fail('Check the existing selling decision before restoring this copy.')
    }
  }
  if (tables.has('marketplace_listing_drafts')) {
    const open = await tx.execute({
      sql: "SELECT 1 FROM marketplace_listing_drafts WHERE card_id=? AND status NOT IN ('withdrawn','ended') LIMIT 1",
      args: [publicId],
    })
    if (open.rows.length) throw fail('Check the existing marketplace listing before restoring this copy.')
  }
  const removed = await tx.execute({
    sql: "DELETE FROM storefront_copy_locks WHERE copy_id=? AND status='gifted' AND order_id=?",
    args: [publicId, lock.order_id],
  })
  if (removed.rowsAffected !== 1) throw fail('Gift changed. Refresh inventory.')
  await tx.commit()
  return {status:'owned'}
}

export async function recordInventoryDisposition(db, input, bundleCopyIds, singles) {
  const {sourceId, copyId, status} = input || {}
  if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 200 ||
      typeof copyId !== 'string' || !copyId || copyId.length > 250 ||
      !['sold', 'gifted', 'owned'].includes(status)) {
    throw fail('Choose a physical copy and a valid inventory status.', 400)
  }

  const publicId = createHash('sha256').update(copyId).digest('hex').slice(0, 16)
  const tx = await db.transaction('write')
  try {
    const copy = (await tx.execute({
      sql: 'SELECT data FROM inventory_lookup_copies WHERE source_id=? AND copy_id=?',
      args: [sourceId, copyId],
    })).rows[0]
    if (!copy) throw fail('This physical copy could not be found.', 404)

    const lock = (await tx.execute({
      sql: 'SELECT status,order_id FROM storefront_copy_locks WHERE copy_id=?',
      args: [publicId],
    })).rows[0]
    const card = JSON.parse(copy.data)
    if (status === 'owned') return await restoreGift(tx, publicId, input.giftVersion, lock, card, bundleCopyIds, singles)
    if ((lock?.status || card.ownership) === status) return {status,giftVersion:giftVersion(lock)}
    if (card.ownership !== 'owned' || (lock && lock.status !== 'marketplace')) {
      throw fail('This copy is already reserved or has left inventory. Refresh to check its status.')
    }
    if (bundleCopyIds.has(publicId)) throw fail('This card is assigned to a team bundle. Reconcile the bundle first.')

    const tables = await tx.execute("SELECT 1 FROM sqlite_master WHERE name='marketplace_listing_drafts'")
    if (tables.rows.length) {
      const openSubmissions = await tx.execute({
        sql: "SELECT 1 FROM marketplace_listing_drafts WHERE card_id=? AND status IN ('publishing','uncertain')",
        args: [publicId],
      })
      if (openSubmissions.rows.length) throw fail('Resolve this copy’s pending marketplace submission first.')
      await tx.execute({
        sql: "UPDATE marketplace_listing_drafts SET status='withdrawn', verified=NULL, revision=revision+1, updated_at=? WHERE card_id=? AND status IN ('draft','verified')",
        args: [Date.now(), publicId],
      })
    }
    // Checkout and marketplace publication use this same exact-copy lock.
    // Store the owner decision outside the scanner mirror so a sync cannot erase it.
    const orderId = 'owner-inventory:' + new Date().toISOString()
    await tx.execute({
      sql: 'INSERT INTO storefront_copy_locks VALUES(?,?,?) ON CONFLICT(copy_id) DO UPDATE SET status=excluded.status',
      args: [publicId, orderId, status],
    })
    await tx.commit()
    return {status,giftVersion:giftVersion({status,order_id:lock?.order_id ?? orderId})}
  } finally {
    tx.close()
  }
}
