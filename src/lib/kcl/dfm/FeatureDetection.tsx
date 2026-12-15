import { useSignals } from '@preact/signals-react/runtime'
import type { Inspector } from '@src/lib/kcl/dfm/inspection'

export function FeatureDetection({ inspector }: { inspector: Inspector }) {
  useSignals()
  const data = inspector.result.value
  if (!data) return null
  const selected = inspector.selected.value
  return (
    <aside className="flex w-52 flex-col gap-3 overflow-auto border-l b-4 p-3">
      <strong>Feature detection</strong>
      {data.failures.length > 0 ? (
        <p role="alert">
          Hole detection unavailable. Dihedral classification failed for{' '}
          {data.failures.length} links.
        </p>
      ) : (
        <>
          <select
            aria-label="Hole type"
            className="bg-transparent"
            value={inspector.pattern.value}
            disabled={inspector.busy.value}
            onChange={(e) =>
              void inspector.detect(
                e.target.value === 'blind' ? 'blind' : 'through'
              )
            }
          >
            <option value="through">Through holes</option>
            <option value="blind">Blind holes</option>
          </select>
          {data.holes.length === 0 ? (
            <p>No {inspector.pattern.value} holes detected.</p>
          ) : (
            <>
              {data.holes.map((hole) => (
                <label key={hole.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(hole.id)}
                    onChange={(e) => {
                      const next = new Set(selected)
                      if (e.target.checked) next.add(hole.id)
                      else next.delete(hole.id)
                      inspector.selected.value = next
                    }}
                  />{' '}
                  Hole {hole.id + 1}
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={inspector.surroundings.value}
                  onChange={(e) => {
                    inspector.surroundings.value = e.target.checked
                  }}
                />{' '}
                Show surroundings
              </label>
              <label>
                Opacity{' '}
                <input
                  className="w-full"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  disabled={!inspector.surroundings.value}
                  value={inspector.opacity.value}
                  onChange={(e) => {
                    inspector.opacity.value = e.target.valueAsNumber
                  }}
                />
              </label>
            </>
          )}
        </>
      )}
    </aside>
  )
}
