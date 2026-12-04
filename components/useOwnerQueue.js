'use client'

import {useCallback, useEffect, useRef, useState} from 'react'

export function useOwnerQueue(endpoint, refreshMs = 0) {
 const [data, setData] = useState(null)
 const [error, setError] = useState('')
 const [loading, setLoading] = useState(true)
 const inFlight = useRef(null)
 const refresh = useCallback(async () => {
  if (inFlight.current) return
  const controller = new AbortController()
  inFlight.current = controller
  setLoading(true)
  try {
   const response = await fetch(endpoint, {cache:'no-store', signal:controller.signal})
   const result = await response.json()
   if (!response.ok) throw Error(result.error)
   if (!controller.signal.aborted) {
    setData(result)
    setError('')
   }
  } catch (err) {
   if (!controller.signal.aborted) setError(err.message || 'Could not load this view.')
  } finally {
   if (inFlight.current === controller) {
    inFlight.current = null
    setLoading(false)
   }
  }
 }, [endpoint])
 useEffect(() => {
  refresh()
  const timer = refreshMs ? setInterval(() => { if (!document.hidden) refresh() }, refreshMs) : null
  return () => {
   clearInterval(timer)
   inFlight.current?.abort()
   inFlight.current = null
  }
 }, [refresh, refreshMs])
 return {data, error, loading, refresh}
}
