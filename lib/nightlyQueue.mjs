// Finish available work inside a single invocation. Never sleep, poll for new
// arrivals or launch another request. Incomplete jobs keep their durable leases.
export async function drainNightly(step, until, limit = 120, now = Date.now) {
  const counts = {}
  let remaining = limit
  while (remaining > 0 && now() < until) {
    // One claim on an empty queue, then at most three concurrent workers.
    const width = Math.min(remaining, remaining === limit ? 1 : 3)
    const wave = await Promise.all(Array.from({length: width}, () => step()))
    for (const status of wave) {
      if (status !== 'empty') counts[status] = (counts[status] || 0) + 1
    }
    if (wave.includes('empty')) return counts
    remaining -= width
  }
  return {...counts, deferredCheck: true}
}
