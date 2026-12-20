import { sellerMarket } from '@/lib/readySales.mjs'
import { drainNightly } from '@/lib/nightlyQueue.mjs'
import { combineCaptures, activeSingle } from '@/lib/combineCaptures.js'
import { timingSafeEqual } from 'node:crypto'
import { prepareSpeech } from '@/lib/captureSpeech.mjs'
import { priceCorrectedCaptures } from '@/lib/ebayQueue'
import { getTurso } from '@/lib/db'
import { captureStore } from '@/lib/captureStore.mjs'
import { expireCapturePreparationLeases, prepareNextCapture } from '@/lib/capturePreparation.mjs'

import { prepareRecognitionQueue, recognizeNextCapture } from '@/lib/captureRecognition.mjs'
export const dynamic = 'force-dynamic'
export const maxDuration = 800

function authorized(request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const expected = Buffer.from('Bearer ' + secret)
  const actual = Buffer.from(request.headers.get('authorization') || '')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export async function GET(request) {
  const headers = { 'Cache-Control': 'no-store' }
  if (!authorized(request)) return Response.json({ error: 'Unauthorized' }, { status: 401, headers })

  try {
    const db = getTurso()
    const captures = captureStore(db)
    // UTC nightly batch. Reserve time for recognition, pricing and pending
    // quantity checks even if there are several voice recordings to import.
    const started = Date.now()
    const speechUntil = started + 180_000
    const {rowsAffected: queued, maintenance} = await captures.enqueueReceived(
      (files, batch) => prepareSpeech(files, batch, undefined, speechUntil),
      started + 300_000
    )
    if (maintenance) return Response.json({ maintenance: true }, { headers })
    await expireCapturePreparationLeases(db)
    const results = {}
    results.photos = await drainNightly(() => prepareNextCapture(db, captures), started + 445_000)
    await prepareRecognitionQueue(db)
    let market
    const getMarket = () => market ??= sellerMarket(db)
    results.recognition = await drainNightly(() => recognizeNextCapture(db, activeSingle, getMarket), started + 625_000)
    if (Date.now() < started + 695_000) {
      try { results.priceChecks = await priceCorrectedCaptures(db, undefined, getMarket) }
      catch (err) { console.error('Corrected capture pricing will retry', err.name) }
    }
    if (Date.now() < started + 750_000) {
      try { results.combined = await combineCaptures(db, started + 750_000) }
      catch (err) { console.error('Capture quantity check deferred', err.name) }
    }
    console.info('Nightly intake', { queued, results })
    return Response.json({ queued, results }, { headers })
  } catch (error) {
    console.error('Capture photo preparation:', error.message)
    return Response.json({ error: 'Capture preparation will retry.' }, { status: 503, headers })
  }
}
