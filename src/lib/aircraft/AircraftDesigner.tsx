import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Polars } from '@src/lib/aircraft/Polars'
import { ribSheet } from '@src/lib/aircraft/ribSheet'
import { profiles } from '@src/lib/aircraft/analysis'
import { type Aircraft, templates, sparMargin } from '@src/lib/aircraft/design'
import {
  aircraftEdits,
  canCreate,
  dimensions,
  type Field,
  readAircraft,
} from '@src/lib/aircraft/document'
import { aircraftKcl } from '@src/lib/aircraft/kcl'
import {
  AirfoilTable,
  Assumptions,
  compareCsv,
  FlightReport,
  Metrics,
} from '@src/lib/aircraft/Results'
import { SectionDrawing } from '@src/lib/aircraft/SectionDrawing'
import {
  AircraftPreview,
  type AircraftViews,
} from '@src/lib/aircraft/AircraftPreview'
import type {
  EditorAreaProps,
  Editor,
} from '@src/lib/editors/registry/contract'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { useContext, useLayoutEffect, useMemo, useState } from 'react'
import type { Text } from '@codemirror/state'
import styles from './Aircraft.module.css'

type Panel = 'Wing' | 'Airframe' | 'Flight'
type Report = 'Cruise' | 'Polars' | 'Rank airfoils' | 'Assumptions'
const groups: Record<Panel, Field[]> = {
  Wing: ['span', 'chord', 'taper', 'sweep', 'dihedral', 'washout'],
  Airframe: ['length', 'diameter', 'tailSpan', 'ribs', 'spar', 'sparPosition'],
  Flight: ['speed', 'mass', 'altitude', 'battery', 'efficiency', 'extraDrag'],
}

function Switcher<T extends string>({
  items,
  current,
  onSelect,
}: {
  items: T[]
  current: T
  onSelect: (item: T) => void
}) {
  return (
    <div className={styles.segment}>
      {items.map((name) => (
        <ActionButton
          Element="button"
          size="sm"
          variant={current === name ? 'primary' : 'ghost'}
          key={name}
          type="button"
          aria-pressed={name === current}
          onClick={() => onSelect(name)}
        >
          {name}
        </ActionButton>
      ))}
    </div>
  )
}

function Control({
  field,
  revision,
  value,
  onChange,
}: {
  field: Field
  revision: Text
  value: number
  onChange: (n: number) => void
}) {
  const [name, unit, min, max, step] = dimensions[field]
  const [pending, setDraft] = useState<{ revision: Text; value: string }>()
  const draft = pending?.revision === revision ? pending.value : undefined
  const commit = () => {
    if (draft !== undefined && draft !== '' && Number.isFinite(+draft)) {
      const n = Math.min(
        max,
        Math.max(min, Math.round(Number(draft) / step) * step)
      )
      onChange(Number(n.toFixed(2)))
    }
    setDraft(undefined)
  }
  return (
    <div className={styles.control}>
      <div>
        <span>{name}</span>
        <label>
          <input
            type="number"
            aria-label={name}
            value={draft ?? value}
            min={min}
            max={max}
            step={step}
            onChange={(event) =>
              setDraft({ revision, value: event.target.value })
            }
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') setDraft(undefined)
            }}
          />
          <span>{unit}</span>
        </label>
      </div>
      <input
        type="range"
        data-geometry={!groups.Flight.includes(field)}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={name}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </div>
  )
}

function download(name: string, data: string) {
  const url = URL.createObjectURL(
    new Blob([data], { type: 'text/plain;charset=utf-8' })
  )
  const link = document.createElement('a')
  link.download = name
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

const ends: Array<'root' | 'tip'> = ['root', 'tip']

export default function AircraftDesigner({
  editor,
  active,
  context,
}: EditorAreaProps<AircraftViews>) {
  useSignals()
  const visible = useAreaVisibility()
  return (
    <PanelBody
      key={editor.src.value}
      editor={editor}
      views={context}
      visible={active && visible}
    />
  )
}

function PanelBody({
  editor,
  visible,
  views,
}: {
  editor: Editor
  visible: boolean
  views: AircraftViews
}) {
  useSignals()
  const { projectReadOnly } = useContext(AreaPresentationContext)
  const [panel, setPanel] = useState<Panel>('Wing')
  const [report, setReport] = useState<Report>('Cruise')
  const [baseline, setBaseline] = useState<Aircraft>()
  const [starter, setStarter] = useState(templates[0])
  const [failed, setFailed] = useState(false)
  const edits = useMemo(() => aircraftEdits(editor), [editor])
  const source = editor.contents.value
  const revision = editor.state.doc
  const saved = useMemo(() => readAircraft(source), [source])
  const readOnly = editor.readOnly.value || projectReadOnly
  useLayoutEffect(() => edits.cancel, [edits, visible, readOnly])
  const sample = edits.preview.value
  const preview =
    visible && !readOnly && sample?.base === revision ? sample : undefined
  const blank = canCreate(source)
  const d = preview?.design ?? saved?.design ?? starter
  const frame = saved?.frame ?? false
  const write = (target: Aircraft, structure = frame) => {
    if (readOnly || !visible) return
    setFailed(!edits.write(revision, target, structure))
  }
  const change = (edit: Partial<Aircraft>) => write({ ...d, ...edit })
  const study = { d, baseline, change }
  const margin = sparMargin(d)
  const filename = `${d.template.toLowerCase().replaceAll(' ', '-')}-${d.root}-${d.tip}`
  const exportKcl = () =>
    download(
      `${filename}${frame ? '-structure' : ''}.kcl`,
      aircraftKcl(d, frame)
    )
  const selector = (
    <select
      aria-label="Aircraft template"
      value={d.template}
      disabled={Boolean(saved && readOnly)}
      onChange={(event) => {
        const template = templates.find(
          (t) => t.template === event.target.value
        )
        if (template) {
          if (saved) write(template)
          else setStarter(template)
        }
      }}
    >
      {templates.map((t) => (
        <option key={t.template}>{t.template}</option>
      ))}
    </select>
  )
  if (!saved) {
    return (
      <div className={styles.root}>
        <div className={styles.start}>
          <strong className="text-sm">
            {blank && !readOnly ? 'Start an aircraft' : 'Live editing paused'}
          </strong>
          <p className="text-2">
            {readOnly
              ? 'This file is read-only. Open a writable KCL file to design an aircraft.'
              : blank
                ? 'Choose a starting point. Changes will update this file and the Modeling view.'
                : 'This file contains custom KCL. Your code is protected. Undo the manual edit or open a blank KCL file.'}
          </p>
          {selector}
          <SectionDrawing d={starter} />
          <span className="text-2">
            {starter.span} mm span · NACA {starter.root} / {starter.tip}
          </span>
          <ActionButton
            Element="button"
            variant="accent"
            onClick={!readOnly && blank ? () => write(starter) : exportKcl}
          >
            {!readOnly && blank ? 'Create aircraft' : 'Download template'}
          </ActionButton>
          {failed && (
            <p role="alert">The file changed. Review it before trying again.</p>
          )}
        </div>
      </div>
    )
  }
  return (
    <div
      className={styles.root}
      onPointerDownCapture={(e) => {
        if (
          e.target instanceof HTMLInputElement &&
          visible &&
          !readOnly &&
          e.target.dataset.geometry !== undefined &&
          e.button === 0
        ) {
          // Commit a focused number field before starting the drag's undo step.
          e.target.focus({ preventScroll: true })
          e.target.setPointerCapture?.(e.pointerId)
          edits.begin(e.target.dataset.geometry === 'true')
        }
      }}
      onPointerUpCapture={() => edits.finish()}
      onLostPointerCapture={() => edits.finish()}
      onPointerCancel={edits.cancel}
    >
      {preview?.geometry && (
        <AircraftPreview
          views={views}
          design={d}
          frame={frame}
          committed={preview.committed}
          clear={edits.cancel}
        />
      )}
      <header className={styles.toolbar}>
        {selector}
        <span className={styles.live}>
          {readOnly ? 'Read-only' : preview ? 'Preview' : 'Live KCL'}
        </span>
        <select
          aria-label="Download design or comparison"
          value=""
          onChange={(event) => {
            if (event.target.value === 'csv')
              download(`${filename}.csv`, compareCsv(d))
            else if (event.target.value === 'dxf')
              download(`${filename}-ribs.dxf`, ribSheet(d))
            else exportKcl()
          }}
        >
          <option value="" disabled>
            Export
          </option>
          <option value="kcl">Download KCL</option>
          <option value="csv">32 profiles CSV</option>
          <option value="dxf">Rib templates DXF</option>
        </select>
      </header>
      {failed && (
        <div role="alert" className={styles.alert}>
          The document changed. The previous edit was skipped.
        </div>
      )}
      <div className={styles.scroll}>
        <div className={styles.actions}>
          <fieldset disabled={readOnly}>
            <Switcher<'Skin' | 'Structure'>
              items={['Skin', 'Structure']}
              current={frame ? 'Structure' : 'Skin'}
              onSelect={(mode) => write(d, mode === 'Structure')}
            />
          </fieldset>
          <div className="flex items-center gap-1">
            {baseline ? (
              <>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  disabled={readOnly}
                  onClick={() => write(baseline)}
                >
                  Restore pin
                </ActionButton>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setBaseline(undefined)}
                >
                  Unpin
                </ActionButton>
              </>
            ) : (
              <ActionButton
                Element="button"
                size="sm"
                variant="secondary"
                onClick={() => setBaseline(d)}
              >
                Pin design
              </ActionButton>
            )}
            <ActionButton
              Element="button"
              size="sm"
              variant="ghost"
              disabled={readOnly}
              onClick={() =>
                write(templates.find((t) => t.template === d.template) ?? d)
              }
            >
              Reset
            </ActionButton>
          </div>
        </div>
        <div className={styles.sections}>
          <Switcher<Panel>
            items={['Wing', 'Airframe', 'Flight']}
            current={panel}
            onSelect={setPanel}
          />
          <fieldset disabled={readOnly} className={styles.inputs}>
            {panel === 'Wing' && (
              <>
                <div className={styles.foils}>
                  {ends.map((key) => (
                    <label key={key}>
                      <span>{key === 'root' ? 'Root' : 'Tip'} airfoil</span>
                      <select
                        aria-label={
                          key === 'root' ? 'Root airfoil' : 'Tip airfoil'
                        }
                        value={d[key]}
                        onChange={(event) =>
                          change({ [key]: event.target.value })
                        }
                      >
                        {profiles.map((code) => (
                          <option key={code} value={code}>
                            NACA {code}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <SectionDrawing d={d} />
              </>
            )}
            {panel === 'Airframe' && <SectionDrawing d={d} frame />}
            {groups[panel]
              .filter((field) => field !== 'tailSpan' || d.tailSpan)
              .map((field) => (
                <Control
                  key={field}
                  field={field}
                  revision={revision}
                  value={d[field]}
                  onChange={(n) => change({ [field]: n })}
                />
              ))}
          </fieldset>
          {panel === 'Airframe' && (
            <p className="text-2">
              Spar position is measured from the leading edge. Set mass and drag
              separately under Flight.
            </p>
          )}
          {panel === 'Flight' && (
            <p className="text-2">
              Include the battery in all-up mass. Other drag area accounts for
              the fuselage, tail and accessories.
            </p>
          )}
          {margin < 0 && (
            <p role="alert" className={styles.alert}>
              Spar exceeds section by {(-margin).toFixed(1)} mm. Reduce its
              diameter under Airframe.
            </p>
          )}
        </div>
        <div className={styles.summary}>
          <strong>Cruise estimates</strong>
          <span>
            {d.speed} m/s · {d.mass} kg
          </span>
        </div>
        <Metrics {...study} />
        <div className={styles.results}>
          <Switcher<Report>
            current={report}
            items={['Cruise', 'Polars', 'Rank airfoils', 'Assumptions']}
            onSelect={setReport}
          />
          {report === 'Cruise' ? (
            <FlightReport {...study} readOnly={readOnly} />
          ) : report === 'Polars' ? (
            <Polars d={d} />
          ) : report === 'Rank airfoils' ? (
            <AirfoilTable
              {...study}
              active={visible && (!preview || preview.committed)}
              readOnly={readOnly}
              exportPairs={(rows) =>
                download(`${filename}-pairs.csv`, compareCsv(d, rows))
              }
            />
          ) : (
            <Assumptions d={d} />
          )}
        </div>
      </div>
    </div>
  )
}
