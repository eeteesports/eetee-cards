import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'

export const preparationSchema = [
  `CREATE TABLE IF NOT EXISTS capture_preparation_jobs (
    session_id TEXT NOT NULL, card_id TEXT NOT NULL, front_id TEXT NOT NULL, back_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
    available_at INTEGER NOT NULL, lease TEXT, message TEXT,
    PRIMARY KEY (session_id, card_id)
  )`,
  `CREATE INDEX IF NOT EXISTS capture_preparation_due ON capture_preparation_jobs(status, available_at)`,
  `CREATE TABLE IF NOT EXISTS capture_prepared_photos (
    session_id TEXT NOT NULL, card_id TEXT NOT NULL, side TEXT NOT NULL,
    asset_id TEXT NOT NULL, original_sha256 TEXT NOT NULL, preview_sha256 TEXT NOT NULL,
    width INTEGER NOT NULL, height INTEGER NOT NULL, data BLOB NOT NULL,
    PRIMARY KEY (session_id, card_id, side)
  )`,
]

export function enqueuePreparation(client, sessionId = null) {
  return client.execute({
    sql: `INSERT OR IGNORE INTO capture_preparation_jobs
      (session_id, card_id, front_id, back_id, available_at)
      SELECT s.id, json_extract(c.value,'$.id'), json_extract(c.value,'$.front'),
        json_extract(c.value,'$.back'), COALESCE(s.finished_at, s.created_at)
      FROM capture_sessions s CROSS JOIN json_each(s.manifest) c
      WHERE s.status='ready' AND (? IS NULL OR s.id=?)
        AND NOT EXISTS (
          SELECT 1 FROM capture_intake_receipts r WHERE r.session_id=s.id
            AND r.card_id=json_extract(c.value,'$.id') AND r.status IN ('imported','linked_existing')
        )`,
    args: [sessionId, sessionId],
  })
}

const leaseMs = 2 * 60 * 1000
const maximumAttempts = 4
const hash = data => createHash('sha256').update(data).digest('hex')

async function claim(db, now, sessionId) {
  const lease = randomUUID()
  const { rows } = await db.execute({
    sql: `UPDATE capture_preparation_jobs SET status='processing', lease=?, available_at=?,
        attempts=attempts+1, message=NULL
      WHERE rowid=(
        SELECT j.rowid FROM capture_preparation_jobs j
        WHERE (? IS NULL OR j.session_id=?) AND j.status IN ('queued','processing') AND j.available_at<=? AND j.attempts<?
          AND NOT EXISTS (SELECT 1 FROM capture_intake_receipts r
            WHERE r.session_id=j.session_id AND r.card_id=j.card_id
              AND r.status IN ('imported','linked_existing'))
        ORDER BY j.available_at, j.session_id, j.card_id LIMIT 1
      ) RETURNING *`,
    args: [lease, now + leaseMs, sessionId, sessionId, now, maximumAttempts],
  })
  return rows[0]
}

export async function capturePreparationProgress(db) {
  const { rows } = await db.execute("SELECT 1 FROM sqlite_master WHERE name='capture_preparation_jobs'")
  if (!rows.length) return []
  return (await db.execute(`SELECT session_id,card_id,status,attempts,message
    FROM capture_preparation_jobs`)).rows
}

export async function expireCapturePreparationLeases(db, now = Date.now()) {
  await db.execute({
    sql: `UPDATE capture_preparation_jobs SET status='blocked', lease=NULL,
        message='Photo preparation stopped before completing its final attempt.'
      WHERE status='processing' AND available_at<=? AND attempts>=?`,
    args: [now, maximumAttempts],
  })
}

async function preview(captures, assetId) {
  const image = await captures.image(assetId)
  if (hash(image.data) !== image.sha256) throw new Error('Original photo failed its checksum.')
  // Honor camera orientation without cropping card edges or altering condition.
  const { data, info } = await sharp(image.data, { limitInputPixels: 50_000_000 })
    .rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, assetId, originalHash: image.sha256, previewHash: hash(data) }
}

async function complete(db, job, front, back) {
  const args = [job.session_id, job.card_id, job.lease]
  const ownedLease = `SELECT 1 FROM capture_preparation_jobs
    WHERE session_id=? AND card_id=? AND lease=? AND status='processing'`
  const result = await db.batch([
    ...Object.entries({ front, back }).map(([side, photo]) => ({
      sql: `INSERT OR IGNORE INTO capture_prepared_photos
        SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (${ownedLease})`,
      args: [job.session_id, job.card_id, side, photo.assetId, photo.originalHash,
        photo.previewHash, photo.width, photo.height, photo.data, ...args],
    })),
    { sql: `UPDATE capture_preparation_jobs SET status='prepared', lease=NULL, message=NULL
        WHERE session_id=? AND card_id=? AND lease=? AND status='processing'`, args },
  ], 'write')
  return result.at(-1).rowsAffected === 1 ? 'prepared' : 'superseded'
}

export async function prepareNextCapture(db, captures, now = Date.now, sessionId = null) {
  const job = await claim(db, now(), sessionId)
  if (!job) return 'empty'
  try {
    const [front, back] = await Promise.all([preview(captures, job.front_id), preview(captures, job.back_id)])
    return await complete(db, job, front, back)
  } catch (error) {
    const status = job.attempts >= maximumAttempts ? 'blocked' : 'queued'
    const result = await db.execute({
      sql: `UPDATE capture_preparation_jobs SET status=?, lease=NULL, available_at=?, message=?
        WHERE session_id=? AND card_id=? AND lease=?`,
      args: [status, now() + 60_000 * 2 ** (job.attempts - 1), String(error.message).slice(0, 250),
        job.session_id, job.card_id, job.lease],
    })
    return result.rowsAffected === 1 ? status : 'superseded'
  }
}
