import { Icon } from '@src/lib/printing/icons'
import { quarterTurn, upright } from '@src/lib/printing/orientation'
import { lowestPlacement, type Settings } from '@src/lib/printing/slicing'

export function PlateControls({
  sizes,
  settings,
  onChange,
}: {
  sizes?: number[][]
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
}) {
  const { frame, scale } = settings
  const lowest = sizes?.length
    ? lowestPlacement(sizes[0], settings, sizes.slice(1))
    : undefined
  const rotated = frame.some((axis, i) => axis !== upright[i])
  const original = scale === 100 && !rotated
  return (
    <details className="zp-options zp-arrange">
      <summary>
        <Icon name="bed" /> Orientation &amp; scale
        {scale !== 100 && <span>{scale ? scale + '%' : '—'}</span>}
        {rotated && <Icon name="refresh" size={12} />}
      </summary>
      <div>
        <div className="zp-row" role="group" aria-label="Rotate 90 degrees">
          {(['X', 'Y', 'Z'] as const).map((axis) => (
            <button
              type="button"
              key={axis}
              disabled={!sizes?.length}
              title={'Rotate 90° around ' + axis}
              aria-label={'Rotate ' + axis + ' 90 degrees'}
              onClick={() => onChange({ frame: quarterTurn(frame, axis) })}
            >
              <Icon name="refresh" size={13} />
              {axis}
            </button>
          ))}
        </div>
        {rotated && (
          <p className="zp-help">
            Bed axes ·{' '}
            {frame
              .map((v) => (v > 0 ? '+' : '−') + 'XYZ'[Math.abs(v) - 1])
              .join(' / ')}
          </p>
        )}
        <div className="zp-pair">
          <label>
            Scale (%)
            <input
              type="number"
              min={10}
              max={300}
              step="any"
              value={scale || ''}
              aria-invalid={scale < 10 || scale > 300}
              onChange={(e) => onChange({ scale: Number(e.target.value) })}
            />
          </label>
          <button
            type="button"
            className="zp-lowest"
            disabled={!lowest || lowest === frame}
            title="Try the three main axes and pick the shortest orientation that fits."
            onClick={() => {
              if (lowest) onChange({ frame: lowest })
            }}
          >
            Minimize Z
          </button>
        </div>
        <div className="zp-row">
          <button
            type="button"
            disabled={original}
            onClick={() => onChange({ scale: 100, frame: upright })}
          >
            Reset placement
          </button>
        </div>
        <p className="zp-help">
          Changes this plate only. The design and source STL stay at their
          original size.
        </p>
      </div>
    </details>
  )
}
