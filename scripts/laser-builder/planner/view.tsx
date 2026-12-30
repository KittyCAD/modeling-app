import React, { useState } from 'react'
import { Drawing, swatch } from '@zoo/ui'
import { signed, type Loop } from './geometry'
import type { Cut } from './nest'
import { useController } from './controller.generated'

export default function Planner() {
  const { state, actions, pending, error } = useController()
  const { stock, sheets, canUndo } = state
  const [gap, setGap] = useState(stock.gap)
  React.useEffect(() => setGap(stock.gap), [stock.gap])
  const [page, turn] = useState(0)
  const [selected, select] = useState('')
  const index = Math.min(page, sheets.length - 1)
  const sheet = sheets[index]

  const [zoom, magnify] = useState(1)
  const [step, seek] = useState(-1)
  const [playing, play] = useState(false)
  const order: { cut: Cut; loop: Loop; size: number }[] = []
  for (const cut of sheet.cuts)
    for (const loop of cut.loops) {
      order.push({ cut, loop, size: Math.abs(signed(loop)) })
    }
  order.sort((a, b) => a.size - b.size)
  const current = Math.min(step, order.length - 1)
  const active = order[current]
  const screen = (loop: Loop) => loop.map(([x, y]) => [x, stock.height - y])
  const shapes = sheet.cuts.map((cut) => ({
    id: cut.id,
    label: cut.label,
    loops: cut.loops.map(screen),
    selected: !active && selected === cut.id,
    accent: cut.ordinal % 6,
  }))
  if (active)
    shapes.push({
      id: 'toolpath',
      label: active.cut.label,
      loops: [screen(active.loop)],
      accent: 2,
      selected: true,
    })
  return (
    <main>
      <header>
        <strong>Laser planner</strong>
        <span>
          {stock.width} × {stock.height} mm
        </span>
        <label>
          Gap
          <input
            type="number"
            step="1"
            min="0.1"
            value={gap}
            onChange={(e) => setGap(+e.target.value)}
          />
          mm
        </label>
        <button disabled={pending} onClick={() => actions.repack(gap)}>
          Nest parts
        </button>
        <button disabled={pending || !canUndo} onClick={() => actions.undo()}>
          Undo
        </button>
      </header>

      <div>
        <button
          aria-pressed={!active}
          onClick={() => {
            seek(-1)
            play(false)
          }}
        >
          Layout
        </button>
        <button aria-pressed={!!active} onClick={() => seek(0)}>
          Cut order
        </button>
        {active && (
          <button
            onClick={() => {
              if (current === order.length - 1) seek(0)
              play(!playing)
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
        )}
        {active && (
          <button disabled={current === 0} onClick={() => seek(current - 1)}>
            Previous
          </button>
        )}
        {active && (
          <button
            disabled={current === order.length - 1}
            onClick={() => seek(current + 1)}
          >
            Next
          </button>
        )}
        {active && (
          <span>
            {current + 1} / {order.length} · {active.cut.label}
          </span>
        )}
        <button
          disabled={zoom <= 1}
          onClick={() => magnify(Math.max(1, zoom / 1.4))}
        >
          −
        </button>
        <button onClick={() => magnify(1)}>{Math.round(zoom * 100)}%</button>
        <button
          disabled={zoom >= 4}
          onClick={() => magnify(Math.min(4, zoom * 1.4))}
        >
          +
        </button>
      </div>
      <Drawing
        label="Sheet layout"
        width={stock.width}
        height={stock.height}
        zoom={zoom}
        shapes={shapes}
        onFrame={
          playing
            ? () => {
                if (current + 1 >= order.length - 1) play(false)
                seek(Math.min(current + 1, order.length - 1))
              }
            : undefined
        }
        onGesture={({ id, dx, dy }) => {
          if (active || pending) return
          const part = sheet.cuts.find((c) => c.id === id)
          if (!part) return
          select(id)
          if (dx || dy) actions.place(index, id, part.x + dx, part.y - dy)
        }}
      />

      {error && <aside role="alert">{error}</aside>}
      <footer>
        {sheets.map((_, i) => (
          <button key={i} aria-pressed={index === i} onClick={() => turn(i)}>
            Sheet {i + 1}
          </button>
        ))}
        {sheet.cuts.map((c) => (
          <button
            key={c.id}
            style={{ color: swatch(c.ordinal) }}
            aria-pressed={selected === c.id}
            onClick={() => select(c.id)}
          >
            {c.label} · {c.id}
          </button>
        ))}
      </footer>
    </main>
  )
}
