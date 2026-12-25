import { Icon } from '@src/lib/printing/icons'
import type { Paths } from '@src/lib/printing/toolpaths'
import { useEffect, useId, useState } from 'react'

export function LayerInspector({
  paths,
  layer,
  seek,
  flat,
  single,
  onSingle,
}: {
  paths: Paths
  layer: number
  seek: (layer: number) => void
  flat: boolean
  single: boolean
  onSingle: (value: boolean) => void
}) {
  const slider = useId()
  const [playing, setPlaying] = useState(false)
  const [draft, setDraft] = useState<string>()
  const last = paths.layers.length
  const current = paths.layers[layer - 1]
  const moves = current.end - (paths.layers[layer - 2]?.end ?? 0)
  function jump(next: number) {
    setPlaying(false)
    setDraft(undefined)
    if (Number.isInteger(next) && next >= 1 && next <= last) seek(next)
  }
  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => {
      if (layer >= last) setPlaying(false)
      else seek(layer + 1)
    }, 125)
    return () => window.clearTimeout(timer)
  }, [playing, layer, last, seek])
  return (
    <div className="zp-scrub">
      <div className="zp-line">
        <label htmlFor={slider}>Layer</label>
        <input
          className="zp-layer-index"
          aria-label="Go to layer"
          type="number"
          min={1}
          max={last}
          value={draft ?? layer}
          onFocus={(e) => {
            setPlaying(false)
            e.currentTarget.select()
          }}
          onChange={(e) => {
            const n = e.target.valueAsNumber
            setDraft(e.target.value)
            if (Number.isInteger(n) && n > 0 && n <= last) seek(n)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
          }}
          onBlur={() => setDraft(undefined)}
        />
        <span>/ {last}</span>
        <span>{current.z.toFixed(2)} mm</span>
        <span className="zp-moves">{moves.toLocaleString()} moves</span>
        {!flat && (
          <label className="zp-inline">
            <input
              type="checkbox"
              checked={single}
              onChange={(e) => onSingle(e.currentTarget.checked)}
            />
            Single layer
          </label>
        )}
      </div>
      <div className="zp-transport">
        <button
          type="button"
          disabled={last <= 1}
          aria-label={playing ? 'Pause playback' : 'Play layers'}
          title={playing ? 'Pause playback' : 'Play layers'}
          onClick={() => {
            if (!playing && layer === last) seek(1)
            setPlaying(!playing)
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} size={14} />
        </button>
        <button
          type="button"
          disabled={layer <= 1}
          aria-label="Previous layer"
          title="Previous layer"
          onClick={() => jump(layer - 1)}
        >
          <Icon name="previous" size={14} />
        </button>
        <input
          aria-label="Preview layer"
          id={slider}
          type="range"
          min={1}
          max={last}
          value={layer}
          onChange={(e) => jump(e.currentTarget.valueAsNumber)}
        />
        <button
          type="button"
          disabled={layer >= last}
          aria-label="Next layer"
          title="Next layer"
          onClick={() => jump(layer + 1)}
        >
          <Icon name="next" size={14} />
        </button>
      </div>
    </div>
  )
}
