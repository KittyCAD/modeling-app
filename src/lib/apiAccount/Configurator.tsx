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

const destinations = ['Web app', 'AI assistant', 'SDK'] as const
const docs = 'https://zoo.dev/docs/developer-tools/'

function Sdk({ part }: { part: Flange }) {
  const [language, setLanguage] = useState<Language>('Python')
  const python = language === 'Python'
  const example = sdkExample(part, language)
  return (
    <>
      <div className={styles.row}>
        <button
          className={styles.tab}
          type="button"
          aria-pressed={python}
          onClick={() => setLanguage('Python')}
        >
          Python
        </button>
        <button
          className={styles.tab}
          type="button"
          aria-pressed={!python}
          onClick={() => setLanguage('TypeScript')}
        >
          TypeScript
        </button>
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

function Takeaway({ part }: { part: Flange }) {
  const [destination, setDestination] =
    useState<(typeof destinations)[number]>('Web app')
  const page = useMemo(
    () => new Blob([configurator(part)], { type: 'text/html;charset=utf-8' }),
    [part]
  )
  const prompt = assistantPrompt(part)
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef(destination)
  useLayoutEffect(() => {
    if (previous.current !== destination) {
      panel.current?.scrollIntoView({ block: 'nearest' })
      previous.current = destination
    }
  }, [destination])
  return (
    <div ref={panel} className={styles.takeaway}>
      <div className={styles.row} role="group" aria-label="Use this design">
        <strong className="mr-auto text-sm">Use this design</strong>
        {destinations.map((item) => (
          <button
            type="button"
            className={styles.tab}
            key={item}
            aria-pressed={item === destination}
            onClick={() => {
              setDestination(item)
            }}
          >
            {item}
          </button>
        ))}
      </div>
      {destination === 'Web app' ? (
        <div className={styles.handoff}>
          <div>
            <strong>Share an interactive drawing</strong>
            <p>
              Anyone can adjust this plate and export a DXF offline. All they
              need is a browser.
            </p>
            <External href={docs + 'components/web-view'}>
              Explore 3D embeds
            </External>
          </div>
          <Download
            blob={page}
            name="flange.html"
            label="Download web app"
            primary
          />
        </div>
      ) : destination === 'AI assistant' ? (
        <>
          <div className={styles.row}>
            <strong>Rebuild this plate in editable KCL</strong>
            <External href={docs + 'mcp'}>Set up Zoo MCP</External>
          </div>
          <p className="m-0 text-xs text-2">
            Copy this prompt into Codex or Claude with Zoo MCP connected. It
            follows the dimensions above.
          </p>
          <Code language="MCP prompt" text={prompt} key={prompt} />
        </>
      ) : (
        <Sdk part={part} />
      )}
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
  const profile = useMemo(
    () => new Blob([drawing(part)], { type: 'application/dxf' }),
    [part]
  )
  return (
    <>
      <div className={styles.design}>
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
      <div className={styles.row}>
        <span className="mr-auto text-2">
          {part.holes} × Ø{drill} on a Ø{pitch} mm bolt circle
        </span>
        <Download blob={profile} name="flange.dxf" label="Download DXF" />
        <button
          type="button"
          className={styles.link}
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([stl(part)], { type: 'model/stl' })
            )
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = 'flange.stl'
            anchor.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
          }}
        >
          Download STL
        </button>
      </div>
      <Takeaway part={part} />
    </>
  )
}
