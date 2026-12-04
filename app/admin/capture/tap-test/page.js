'use client'

import { useState } from 'react'

export default function TapTestPage() {
  const [result, setResult] = useState(null)

  function record(event) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - left
    const y = event.clientY - top
    const click = event.type === 'click'

    setResult(previous => {
      const samePress = click && previous?.event === 'Pointer down' &&
        Math.abs(previous.x - x) <= 4 && Math.abs(previous.y - y) <= 4
      return {
        x, y, width, height,
        count: (previous?.count ?? 0) + (samePress ? 0 : 1),
        event: click ? 'Click' : 'Pointer down',
        input: event.pointerType || (samePress ? previous.input : ''),
      }
    })
  }

  return (
    <section className="vn11-surface" onPointerDown={record} onClick={record}>
      <style>{tapTestStyles}</style>
      <div className="vn11-readout" aria-live="polite">
        <h1>Remote tap test</h1>
        {result ? (
          <>
            <p>{Math.round(result.x)}, {Math.round(result.y)} px · {(result.x / result.width * 100).toFixed(1)}% across, {(result.y / result.height * 100).toFixed(1)}% down</p>
            <p>{result.event}{result.input ? ` · ${result.input}` : ''} · {result.count} received · {Math.round(result.width)} × {Math.round(result.height)} viewport</p>
          </>
        ) : <p>Press the VN11’s middle OK button. A marker will show where Safari receives the tap.</p>}
      </div>
      {result && <span className="vn11-marker" style={{ left: result.x, top: result.y }} aria-hidden="true" />}
    </section>
  )
}

const tapTestStyles = `
.vn11-surface {
  position: fixed;
  inset: 0;
  overflow: hidden;
  touch-action: manipulation;
  user-select: none;
  background-color: #0b1813;
  background-image:
    linear-gradient(to right, #36574a 1px, transparent 1px),
    linear-gradient(to bottom, #36574a 1px, transparent 1px);
  background-size: 10% 10%;
  color: #eef4ee;
}

.vn11-readout {
  position: absolute;
  inset: 12px 12px auto;
  width: fit-content;
  max-width: calc(100% - 24px);
  padding: 10px 14px;
  border: 1px solid #55796b;
  border-radius: 10px;
  background: #10251e;
  pointer-events: none;
}

.vn11-surface .vn11-readout h1 {
  margin: 0 0 4px;
  font-size: 18px;
}

.vn11-surface .vn11-readout p {
  margin: 0;
  font-size: 14px;
}

.vn11-marker {
  position: absolute;
  width: 30px;
  height: 30px;
  transform: translate(-50%, -50%);
  border: 2px solid #d9f49c;
  border-radius: 50%;
  background: radial-gradient(circle, #d9f49c 0 3px, transparent 4px);
  box-shadow: 0 0 0 2px #0b1813;
  pointer-events: none;
}
`
