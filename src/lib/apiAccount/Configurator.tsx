import { CustomIcon } from '@src/components/CustomIcon'
import { useMemo, useState, useRef, useLayoutEffect } from 'react'
import {
  type Flange,
  configurator,
  plate,
  sdkExample,
  stl,
} from '@src/lib/apiAccount/flange'
import {
  controls,
  drawing,
  initial,
  materials,
  measure,
} from '@src/lib/apiAccount/flangeModel'
import { assistantPrompt } from '@src/lib/apiAccount/playgrounds'
import { SampleViewer } from '@src/lib/home/SampleViewer'
import { Download } from '@src/lib/apiAccount/ModelPreview'
import { Code, External } from '@src/lib/apiAccount/Examples'
import type { Language } from '@src/lib/apiAccount/exampleCode'
import styles from './Playground.module.css'

type Detail = 'MCP' | Language
const docs = 'https://zoo.dev/docs/developer-tools/'

function Sdk({ part, language }: { part: Flange; language: Language }) {
  const python = language === 'Python'
  const example = sdkExample(part, language)
  return (
    <>
      <div className={styles.row}>
        <code>
          {python ? 'pip install kittycad' : 'npm install @kittycad/lib'}
        </code>
        <External
          href={
            'https://github.com/KittyCAD/kittycad.' + (python ? 'py' : 'ts')
          }
        >
          SDK docs
        </External>
      </div>
      <p className="m-0 text-xs text-2">
        Download the STL above and set <code>ZOO_API_TOKEN</code>. Run this{' '}
        {python ? 'Python script' : 'Node.js 24+ .mts file'} beside it to
        compare the file mass with the estimate. The script uploads the STL to
        Zoo. API charges may apply.
      </p>
      <Code language={language} text={example} key={example} />
      <div className={styles.row}>
        Other clients
        <External href="https://github.com/KittyCAD/kittycad.rs">Rust</External>
        <External href="https://github.com/KittyCAD/kittycad.go">Go</External>
      </div>
    </>
  )
}

function exportStl(part: Flange) {
  const url = URL.createObjectURL(new Blob([stl(part)], { type: 'model/stl' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'flange.stl'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function DesignActions({
  part,
  detail,
  select,
}: {
  part: Flange
  detail?: Detail
  select: (detail: Detail) => void
}) {
  const page = useMemo(
    () => new Blob([configurator(part)], { type: 'text/html;charset=utf-8' }),
    [part]
  )
  const profile = useMemo(
    () => new Blob([drawing(part)], { type: 'application/dxf' }),
    [part]
  )

  return (
    <div className={styles.actions} role="group" aria-label="Use this design">
      <section>
        <h3>
          <CustomIcon name="layout" aria-hidden />
          Share a web app
        </h3>
        <div className={styles.row}>
          <Download blob={page} name="flange.html" label="Download web app" />
          <External href={docs + 'components/web-view'}>
            3D embed guide
          </External>
        </div>
      </section>
      <section>
        <h3>
          <CustomIcon name="sparkles" aria-hidden />
          AI assistant · Zoo MCP
        </h3>
        <div className={styles.row}>
          <button
            type="button"
            aria-pressed={detail === 'MCP'}
            onClick={() => select('MCP')}
          >
            Codex or Claude prompt
          </button>
          <External href={docs + 'mcp'}>Set up MCP</External>
        </div>
      </section>
      <section>
        <h3>
          <CustomIcon name="code" aria-hidden />
          Automate with an SDK
        </h3>
        <div className={styles.row}>
          {(['Python', 'TypeScript'] as const).map((language) => (
            <button
              type="button"
              key={language}
              aria-pressed={detail === language}
              onClick={() => select(language)}
            >
              {language}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>
          <CustomIcon name="exportModel" aria-hidden />
          Export CAD files
        </h3>
        <div className={styles.row}>
          <Download blob={profile} name="flange.dxf" label="Download DXF" />
          <button type="button" onClick={() => exportStl(part)}>
            Download STL
          </button>
        </div>
      </section>
    </div>
  )
}

export function Configurator({
  part,
  change,
}: {
  part: Flange
  change: (part: Flange) => void
}) {
  const { grams, pitch, drill } = measure(part)
  const model = useMemo(
    () => ({
      name: 'flange plate',
      color: part.material.color,
      geometry: () => [plate(part)],
    }),
    [part]
  )
  const [detail, setDetail] = useState<Detail>()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (detail) panel.current?.scrollIntoView({ block: 'nearest' })
  }, [detail])
  return (
    <>
      <DesignActions
        part={part}
        detail={detail}
        select={(next) => setDetail(detail === next ? undefined : next)}
      />
      {detail && (
        <div ref={panel} className={styles.detail}>
          <div className={styles.row}>
            <strong className="text-sm mr-auto">
              {detail === 'MCP'
                ? 'Create editable KCL with Zoo MCP'
                : detail + ' · Check the mass of this plate'}
            </strong>
            <button
              type="button"
              className={styles.control}
              onClick={() => setDetail(undefined)}
            >
              Back to design
            </button>
          </div>
          {detail === 'MCP' ? (
            <>
              <p className="m-0 text-xs text-2">
                Copy this prompt into Codex or Claude with Zoo MCP connected. It
                includes your current dimensions and material.
              </p>
              <Code language="MCP prompt" text={assistantPrompt(part)} />
            </>
          ) : (
            <Sdk part={part} language={detail} />
          )}
        </div>
      )}
      <div className={styles.design} hidden={!!detail}>
        <div className={styles.scene}>
          <div className={styles.preview}>
            <SampleViewer
              example={model}
              title="Flange plate"
              preserveView
              initialZoom={1.55}
            />
          </div>
          <div className={styles.measurement}>
            <span>Estimated mass</span>
            <strong aria-live="polite">{grams.toFixed(1)} g</strong>
          </div>
        </div>
        <div className={styles.parameters}>
          <div className={styles.row}>
            <strong className="mr-auto text-sm">Dimensions</strong>
            <button
              type="button"
              className={styles.reset}
              onClick={() => change(initial)}
            >
              Reset
            </button>
          </div>
          {controls.map(({ key, label, min, max }) => (
            <label key={key} className={styles.dimension}>
              <span>{label}</span>
              <span>
                {part[key]}
                {key === 'holes' ? '' : ' mm'}
              </span>
              <input
                type="range"
                min={min}
                max={max}
                aria-label={label}
                value={part[key]}
                onChange={(e) =>
                  change({ ...part, [key]: e.currentTarget.valueAsNumber })
                }
              />
            </label>
          ))}
          <label className={styles.material}>
            Material
            <select
              value={part.material.name}
              onChange={(e) => {
                const material = materials.find(
                  (m) => m.name === e.target.value
                )
                if (material) change({ ...part, material })
              }}
            >
              {materials.map((m) => (
                <option key={m.name}>{m.name}</option>
              ))}
            </select>
          </label>
          <span className="text-xs text-2">
            {part.material.density.toLocaleString()} kg/m³
          </span>
        </div>
      </div>
      {!detail && (
        <span className="text-xs text-2">
          {part.holes} × Ø{drill} on a Ø{pitch} mm bolt circle · The web app
          includes an offline drawing and DXF export.
        </span>
      )}
    </>
  )
}
