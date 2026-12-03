import 'server-only'

const tableExists = async (db, name) => Boolean((await db.execute({
 sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
 args: [name]
})).rows.length)

export async function captureReviews(db, copyId = null) {
 if (!await tableExists(db, 'capture_review_copies')) return new Map()
 const rows = (await db.execute(copyId ? {
  sql: 'SELECT copy_id, data FROM capture_review_copies WHERE copy_id=?',
  args: [copyId]
 } : 'SELECT copy_id, data FROM capture_review_copies')).rows
 return new Map(rows.map(row => [row.copy_id, JSON.parse(row.data)]))
}

export async function captureReviewImage(db, copyId, side, previewHash) {
 if (!await tableExists(db, 'capture_review_images')) return null
 const row = (await db.execute({
  sql: 'SELECT data FROM capture_review_images WHERE copy_id=? AND side=? AND preview_hash=?',
  args: [copyId, side, previewHash]
 })).rows[0]
 return row ? Buffer.from(row.data, 'base64') : null
}
