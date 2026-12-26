import { Icon } from '@src/lib/printing/icons'
import type { Part } from '@src/lib/printing/part'
import { maxCopies } from '@src/lib/printing/slicing'

export function BodySelection({
  parts = [],
  chosen = [],
  choose,
  dimensions,
}: {
  parts?: Part[]
  chosen?: Part[]
  choose: (next: Part[]) => void
  dimensions?: number[][]
}) {
  const primary = chosen[0]
  const sizeLabel = (size: number[]) =>
    size.map((n) => Number(n.toFixed(2))).join(' × ') + ' mm'
  return (
    <>
      <label>
        Solid
        <select
          disabled={!parts.length}
          value={primary?.id ?? ''}
          onChange={(event) =>
            choose(parts.filter((p) => p.id === event.target.value))
          }
        >
          <option value="" disabled>
            Choose a solid
          </option>
          {parts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.selected ? ' (selected)' : ''}
            </option>
          ))}
        </select>
      </label>
      {dimensions && (
        <p className="zp-detail">
          <Icon name="box" size={15} />
          {sizeLabel(dimensions[0])}
        </p>
      )}
      {parts.length > 1 && (
        <details className="zp-bodies">
          <summary>
            Include other solids
            {chosen.length > 1 ? ' (' + chosen.length + ')' : ''}
          </summary>
          <div>
            {parts.map((p) => {
              const i = chosen.indexOf(p)
              return (
                <label key={p.id} className="zp-tick">
                  <input
                    type="checkbox"
                    aria-label={'Include ' + p.label}
                    checked={i >= 0}
                    disabled={
                      p === primary || (i < 0 && chosen.length >= maxCopies)
                    }
                    onChange={(event) =>
                      choose(
                        event.target.checked
                          ? [...chosen, p]
                          : chosen.filter((item) => item !== p)
                      )
                    }
                  />
                  <span>
                    {p.label}
                    {i > 0 && dimensions?.[i] && (
                      <small>{sizeLabel(dimensions[i])}</small>
                    )}
                  </span>
                </label>
              )
            })}
          </div>
          <p className="zp-help">
            Copies repeat the whole set. Each solid is placed separately on the
            bed.
          </p>
        </details>
      )}
    </>
  )
}
