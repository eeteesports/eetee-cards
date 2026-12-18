import { combineCaptures, activeSingle } from '@/lib/combineCaptures.js'
import { timingSafeEqual } from 'node:crypto'
import { prepareSpeech } from '@/lib/captureSpeech.mjs'
import { priceCorrectedCaptures } from '@/lib/ebayQueue'
import { getTurso } from '@/lib/db'
import { captureStore } from '@/lib/captureStore.mjs'
import { expireCapturePreparationLeases, prepareNextCapture } from '@/lib/capturePreparation.mjs'

import { prepareRecognitionQueue, recognizeNextCapture } from '@/lib/captureRecognition.mjs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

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
    const {rowsAffected: queued, maintenance} = await captures.enqueueReceived(prepareSpeech)
    if (maintenance) return Response.json({ maintenance: true }, { headers })
    await expireCapturePreparationLeases(db)
    const results = {}
    const deadline = Date.now() + 40_000

    // Bound work per invocation. Expired leases are picked up on a later run.
    for (let i = 0; i < 12 && Date.now() < deadline - 22000; i += 3) {
      const wave = await Promise.all(Array.from({ length: 3 }, () => prepareNextCapture(db, captures)))
      for (const status of wave) results[status] = (results[status] || 0) + 1
      if (wave.includes('empty')) break
    }
    await prepareRecognitionQueue(db)
    if (Date.now() < deadline - 15000) {
      const reviewed = await Promise.all(Array.from({length:3},()=>recognizeNextCapture(db,activeSingle)))
      for (const status of reviewed) results[status]=(results[status]||0)+1
    }
    if (Date.now() < deadline + 10000) {
      try { results.priceChecks = await priceCorrectedCaptures(db) }
      catch (err) { console.error('Corrected capture pricing will retry', err.name) }
    }
    if (Date.now()<deadline+10000) {
      try { results.combined=await combineCaptures(db,deadline+35000) }
      catch (error) { console.error('Capture quantity check deferred',error.name) }
    }
    return Response.json({ queued, results }, { headers })
  } catch (error) {
    console.error('Capture photo preparation:', error.message)
    return Response.json({ error: 'Capture preparation will retry.' }, { status: 503, headers })
  }
}
