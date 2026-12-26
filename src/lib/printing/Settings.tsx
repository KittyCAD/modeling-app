import { Icon } from '@src/lib/printing/icons'
import { materials } from '@src/lib/printing/materials'
import { PlateControls } from '@src/lib/printing/PlateControls'
import { profiles } from '@src/lib/printing/samples'
import {
  defaultSettings,
  heights,
  maxCopies,
  orcaRoot,
  orcaTag,
  type Settings,
  seams,
  textures,
} from '@src/lib/printing/slicing'

function Choice<T extends string>({
  name,
  values,
  value,
  change,
  disabled,
}: {
  name: string
  values: readonly T[]
  value: T
  change: (next: T) => void
  disabled?: boolean
}) {
  return (
    <label>
      {name}
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const next = values.find((v) => v === e.target.value)
          if (next) change(next)
        }}
      >
        {values.map((v) => (
          <option key={v} value={v}>
            {v[0].toUpperCase() + v.slice(1)}
          </option>
        ))}
      </select>
    </label>
  )
}

export function PrintSettings({
  sizes,
  settings,
  onChange,
}: {
  sizes?: number[][]
  settings: Settings
  onChange: (next: Settings) => void
}) {
  const { copies, printer, layerHeight, infill, supports } = settings
  function patch(change: Partial<Settings>) {
    onChange({ ...settings, ...change })
  }
  return (
    <>
      <PlateControls settings={settings} sizes={sizes} onChange={patch} />
      <section>
        <label>
          Printer profile
          <select
            value={printer}
            onChange={(event) => {
              const next = event.target.value === 'p1s' ? 'p1s' : 'x1c'
              const defaults = defaultSettings(next)
              patch({
                printer: next,
                material: defaults.material,
                plate: defaults.plate,
                layerHeight: defaults.layerHeight,
                infill: defaults.infill,
              })
            }}
          >
            {Object.entries(profiles).map(([id, p]) => (
              <option key={id} value={id}>
                Bambu Lab {p.model}
              </option>
            ))}
          </select>
        </label>
        <p className="zp-detail">
          0.4 mm nozzle · {settings.plate === 'smooth' ? 'Smooth' : 'Textured'}{' '}
          PEI
        </p>
        <label>
          Filament
          <span className="zp-filament">
            <i style={{ background: materials[settings.material].color }} />
            <select
              value={settings.material}
              onChange={(e) =>
                patch({ material: e.target.value === 'petg' ? 'petg' : 'pla' })
              }
            >
              {Object.entries(materials).map(([id, material]) => (
                <option key={id} value={id}>
                  {material.label}
                </option>
              ))}
            </select>
          </span>
        </label>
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
              {heights.map((n) => (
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
              {Array.from({ length: 21 }, (_, i) => i * 5).map((n) => (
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
            {sizes && sizes.length > 1 ? 'Sets' : 'Copies'}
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
                disabled={(copies + 1) * (sizes?.length ?? 1) > maxCopies}
                onClick={() => onChange({ ...settings, copies: copies + 1 })}
              >
                <Icon name="plus" />
              </button>
            </div>
          </div>
        </div>
        {supports !== 'off' && (
          <label className="zp-tick">
            <input
              type="checkbox"
              checked={settings.plateOnly}
              onChange={(e) => patch({ plateOnly: e.target.checked })}
            />
            Build plate supports only
          </label>
        )}
      </section>
      <details className="zp-options">
        <summary>
          <Icon name="settings" /> Advanced settings
        </summary>
        <div>
          <div className="zp-pair">
            <label>
              PEI plate
              <select
                value={settings.plate}
                onChange={(e) =>
                  patch({
                    plate: e.target.value === 'smooth' ? 'smooth' : 'textured',
                  })
                }
              >
                <option value="textured">Textured</option>
                <option value="smooth">Smooth</option>
              </select>
            </label>
            <label>
              Outer brim
              <select
                value={settings.brim}
                onChange={(e) => {
                  const value = e.target.value
                  if (
                    value === 'none' ||
                    value === 'auto' ||
                    value === '3' ||
                    value === '5' ||
                    value === '8'
                  )
                    patch({ brim: value })
                }}
              >
                <option value="auto">Auto</option>
                <option value="none">None</option>
                {['3', '5', '8'].map((width) => (
                  <option key={width} value={width}>
                    {width} mm
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="zp-pair">
            <Choice
              name="Fill pattern"
              values={textures}
              value={infill === 100 ? 'rectilinear' : settings.pattern}
              disabled={infill === 0 || infill === 100}
              change={(pattern) => patch({ pattern })}
            />
            <Choice
              name="Seam"
              values={seams}
              value={settings.seam}
              change={(seam) => patch({ seam })}
            />
          </div>
          <div className="zp-pair">
            <Choice
              name="Wall generator"
              values={['arachne', 'classic'] as const}
              value={settings.generator}
              change={(generator) => patch({ generator })}
            />
            <label>
              Wall loops
              <select
                value={settings.walls}
                onChange={(e) => patch({ walls: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="zp-pair">
            {(['top', 'bottom'] as const).map((side) => (
              <label key={side}>
                {side === 'top' ? 'Top layers' : 'Bottom layers'}
                <select
                  value={settings[side]}
                  onChange={(e) => patch({ [side]: Number(e.target.value) })}
                >
                  {Array.from({ length: 11 }, (_, i) => (
                    <option key={i} value={i}>
                      {i}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() =>
              onChange({
                ...defaultSettings(printer),
                copies,
                scale: settings.scale,
                frame: settings.frame,
              })
            }
          >
            Reset print settings
          </button>
        </div>
      </details>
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
