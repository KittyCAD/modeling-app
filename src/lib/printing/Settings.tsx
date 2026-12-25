import { Icon } from '@src/lib/printing/icons'
import { profiles } from '@src/lib/printing/samples'
import {
  defaultSettings,
  orcaRoot,
  orcaTag,
  type Settings,
} from '@src/lib/printing/slicing'

export function PrintSettings({
  settings,
  onChange,
}: {
  settings: Settings
  onChange: (next: Settings) => void
}) {
  const { copies, printer, layerHeight, infill, supports } = settings
  const preset = profiles[printer]
  return (
    <>
      <section>
        <label>
          Printer profile
          <select
            value={printer}
            onChange={(event) => {
              const next = event.target.value === 'p1s' ? 'p1s' : 'x1c'
              onChange({ ...defaultSettings(next), copies, supports })
            }}
          >
            {Object.entries(profiles).map(([id, p]) => (
              <option key={id} value={id}>
                Bambu Lab {p.model}
              </option>
            ))}
          </select>
        </label>
        <p className="zp-detail">0.4 mm nozzle · {preset.plate}</p>
        <div className="zp-material">
          <i style={{ background: preset.color }} />
          {preset.filament}
        </div>
      </section>
      <section>
        <div className="zp-pair">
          <label>
            Layer height
            <select
              value={layerHeight}
              onChange={(e) =>
                onChange({ ...settings, layerHeight: Number(e.target.value) })
              }
            >
              {[0.12, 0.16, 0.2, 0.24, 0.28].map((n) => (
                <option value={n} key={n}>
                  {n.toFixed(2)} mm
                </option>
              ))}
            </select>
          </label>
          <label>
            Infill
            <select
              value={infill}
              onChange={(e) =>
                onChange({ ...settings, infill: Number(e.target.value) })
              }
            >
              {[0, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100].map((n) => (
                <option value={n} key={n}>
                  {n}%
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="zp-pair">
          <label>
            Supports
            <select
              value={supports}
              onChange={(e) => {
                const value = e.target.value
                if (value === 'off' || value === 'normal' || value === 'tree')
                  onChange({ ...settings, supports: value })
              }}
            >
              <option value="off">Off</option>
              <option value="tree">Tree</option>
              <option value="normal">Normal</option>
            </select>
          </label>
          <div className="zp-copies">
            Copies
            <div>
              <button
                aria-label="Remove copy"
                type="button"
                disabled={copies <= 1}
                onClick={() => onChange({ ...settings, copies: copies - 1 })}
              >
                <Icon name="minus" />
              </button>
              <output aria-label="Copies">{copies}</output>
              <button
                aria-label="Add copy"
                type="button"
                disabled={copies >= 3}
                onClick={() => onChange({ ...settings, copies: copies + 1 })}
              >
                <Icon name="plus" />
              </button>
            </div>
          </div>
        </div>
      </section>
      <section className="zp-credits">
        <p>
          Sliced locally in this browser using{' '}
          <a
            target="_blank"
            rel="noreferrer"
            href={'https://github.com/Hiosdra/OrcaWasm/tree/' + orcaTag}
          >
            OrcaSlicer 2.4.2
          </a>
          .
        </p>
        <div>
          <a target="_blank" rel="noreferrer" href={orcaRoot + 'LICENSE.txt'}>
            AGPL-3.0
          </a>
          {' · '}
          <a target="_blank" rel="noreferrer" href={orcaRoot + 'NOTICE.md.txt'}>
            Notices
          </a>
          {' · '}
          <a
            target="_blank"
            rel="noreferrer"
            href="https://github.com/KittyCAD/modeling-app/tree/codex/orca-print-preview-1225/src/lib/printing"
          >
            Source
          </a>
        </div>
      </section>
    </>
  )
}
