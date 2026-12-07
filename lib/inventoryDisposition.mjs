import {createHash} from 'node:crypto'

const fail = (message, status = 409) => Object.assign(new Error(message), {status})

export async function recordInventoryDisposition(db, input, bundleCopyIds) {
  const {sourceId, copyId, status} = input || {}
  if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 200 ||
      typeof copyId !== 'string' || !copyId || copyId.length > 250 ||
      !['sold', 'gifted'].includes(status)) {
    throw fail('Choose a physical copy and a Sold or Gifted status.', 400)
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
    if ((lock?.status || card.ownership) === status) return {status}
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
    await tx.execute({
      sql: 'INSERT INTO storefront_copy_locks VALUES(?,?,?) ON CONFLICT(copy_id) DO UPDATE SET status=excluded.status',
      args: [publicId, 'owner-inventory:' + new Date().toISOString(), status],
    })
    await tx.commit()
    return {status}
  } finally {
    tx.close()
  }
}
