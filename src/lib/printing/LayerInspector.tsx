import { Icon } from '@src/lib/printing/icons'
import { layerNumbers } from '@src/lib/printing/layer'
import { features, type Paths } from '@src/lib/printing/toolpaths'
import { useEffect, useId, useMemo, useState } from 'react'

export function LayerInspector({
  paths,
  layer,
  filter,
  onFilter,
  seek,
  flat,
  single,
  onSingle,
}: {
  paths: Paths
  layer: number
  filter?: number
  onFilter: (kind?: number) => void
  seek: (layer: number) => void
  flat: boolean
  single: boolean
  onSingle: (value: boolean) => void
}) {
  const slider = useId()
  const [playing, setPlaying] = useState(false)
  const [draft, setDraft] = useState<string>()
  const last = paths.layers.length
  const byFeature = useMemo(
    () => features.map((_, i) => layerNumbers(paths.layers, i)),
    [paths]
  )
  const all = useMemo(() => layerNumbers(paths.layers), [paths])
  const matches = filter === undefined ? all : byFeature[filter]
  const index = matches.indexOf(layer)
  const nextLayer = matches[index + 1]
  const previous = matches[index - 1]
  function chooseFilter(kind?: number) {
    onFilter(kind)
    jump(kind === undefined ? layer : byFeature[kind][0])
  }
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
      if (!nextLayer) setPlaying(false)
      else seek(nextLayer)
    }, 125)
    return () => window.clearTimeout(timer)
  }, [playing, nextLayer, seek])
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
            if (Number.isInteger(n) && n > 0 && n <= last) {
              if (!matches.includes(n)) onFilter(undefined)
              seek(n)
            }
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
          disabled={matches.length <= 1}
          aria-label={playing ? 'Pause playback' : 'Play layers'}
          title={playing ? 'Pause playback' : 'Play layers'}
          onClick={() => {
            if (!playing && !nextLayer) seek(matches[0])
            setPlaying(!playing)
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} size={14} />
        </button>
        <button
          type="button"
          disabled={!previous}
          aria-label="Previous layer"
          title="Previous layer"
          onClick={() => jump(previous)}
        >
          <Icon name="previous" size={14} />
        </button>
        <input
          aria-label="Preview layer"
          id={slider}
          type="range"
          min={1}
          max={matches.length}
          value={index + 1}
          aria-valuetext={'Layer ' + layer + ' of ' + last}
          onChange={(e) => jump(matches[e.currentTarget.valueAsNumber - 1])}
        />
        <button
          type="button"
          disabled={!nextLayer}
          aria-label="Next layer"
          title="Next layer"
          onClick={() => jump(nextLayer)}
        >
          <Icon name="next" size={14} />
        </button>
        <select
          aria-label="Filter layers by feature"
          title="Jump to the first matching layer and step or play through matches"
          value={filter ?? ''}
          onChange={(e) =>
            chooseFilter(
              e.target.value === '' ? undefined : Number(e.target.value)
            )
          }
        >
          <option value="">All layers</option>
          {paths.features.map((i) => (
            <option key={i} value={i}>
              {features[i].name} ({byFeature[i].length})
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
