import {id} from './captureProtocol.mjs'
import {prepareSpeech} from './captureSpeech.mjs'
import {prepareNextCapture} from './capturePreparation.mjs'
import {prepareRecognitionQueue,recognizeNextCapture} from './captureRecognition.mjs'
import {sellerMarket} from './readySales.mjs'
import {drainNightly} from './nightlyQueue.mjs'

// Called only after an authenticated finish receipt. Keep the work bounded by
// the invocation lifetime. The nightly job recovers interrupted leases and
// handles historical corrections and marketplace changes separately.
export async function processFinishedCapture(db, captures, sessionId, activeSingle, started=Date.now()) {
  id(sessionId)
  if (captures.drain) {
    const imported = await captures.drain(
      (files,batch) => prepareSpeech(files,batch,undefined,started+200_000),
      started+290_000,sessionId)
    if (!imported) return {deferred:true}
  }
  const photos=await drainNightly(
    () => prepareNextCapture(db,captures,Date.now,sessionId),started+440_000,200)
  if (Date.now() >= started+680_000) return {photos,deferred:true}
  await prepareRecognitionQueue(db,sessionId)
  let market
  const getMarket=()=>market??=sellerMarket(db)
  const recognition=await drainNightly(
    () => recognizeNextCapture(db,activeSingle,getMarket,sessionId),started+710_000,200)
  return {photos,recognition}
}
