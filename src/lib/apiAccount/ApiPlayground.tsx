import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { authService } from '@src/lib/auth/registry/contract'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { createKCClient } from '@src/lib/kcClient'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import type { Playgrounds } from '@src/lib/apiAccount/playgrounds'
import {
  recipes,
  endpoint,
  runRecipe,
  type Endpoint,
  type Result,
} from '@src/lib/apiAccount/recipeRequest'
import { exampleCode, type Language } from '@src/lib/apiAccount/exampleCode'
import { Download, ModelPreview } from '@src/lib/apiAccount/ModelPreview'
import mount from '@src/lib/apiAccount/mount.step?raw'
import bracket from '@public/kcl-samples/bracket/main.kcl?raw'
import styles from './Playground.module.css'

const sample = new Blob([mount], { type: 'application/octet-stream' })
const kcl = new Blob([bracket], { type: 'text/plain' })
const host = withAPIBaseURL('').replace(/\/+$/, '')
const docs = 'https://zoo.dev/docs/developer-tools/'

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
      className={styles.link}
    >
      {children}
      <CustomIcon
        name="arrowRight"
        className="h-3 w-3 -rotate-45"
        aria-hidden
      />
    </a>
  )
}

function Code({ text, language }: { text: string; language: string }) {
  const [copy, setCopy] = useState('')
  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('Copied')
    } catch {
      setCopy('Select and copy manually')
    }
  }
  return (
    <div className={styles.code} data-command={language === 'CLI command'}>
      <button
        type="button"
        className={styles.copy}
        aria-label={'Copy ' + language}
        title={'Copy ' + language}
        onClick={() => void copyText()}
        onBlur={() => setCopy('')}
      >
        <CustomIcon
          name={copy === 'Copied' ? 'checkmark' : 'clipboard'}
          className="h-4 w-4"
          aria-hidden
        />
        <span aria-live="polite">{copy}</span>
      </button>
      <textarea
        aria-label={language}
        readOnly
        spellCheck={false}
        value={text}
      />
    </div>
  )
}

function ExportKcl() {
  const [format, setFormat] = useState('step')
  return (
    <div className={styles.stack}>
      <strong>Generate a shelf bracket</strong>
      <p className="m-0 text-2">
        Download the parametric sample and edit its dimensions in Zoo. KCL has
        to run before it can be exported.
      </p>
      <div className={styles.row}>
        <Download blob={kcl} name="bracket.kcl" label="Download bracket.kcl" />
        <External href={docs + 'cli/manual/zoo_kcl_export'}>
          CLI setup and export
        </External>
      </div>
      <div className={styles.row}>
        <label>
          Output{' '}
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="step">STEP</option>
            <option value="stl">STL</option>
          </select>
        </label>
        <span className="text-xs text-2">
          Run in the download folder after signing in with zoo auth login.
        </span>
      </div>
      <Code
        language="CLI command"
        text={'zoo kcl export --output-format=' + format + ' bracket.kcl .'}
        key={format}
      />
      <Code language="KCL" text={bracket} />
    </div>
  )
}

type Panel = Language | 'Response'

function Request({
  id,
  token,
  file,
  setFile,
}: {
  id: Endpoint
  token?: string
  file?: File
  setFile: (file?: File) => void
}) {
  const [density, setDensity] = useState('2700')
  const [panel, setPanel] = useState<Panel>('Python')
  const [result, setResult] = useState<Result>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const output = useMemo(
    () => result?.stl && new Blob([result.stl], { type: 'model/stl' }),
    [result?.stl]
  )
  const upload = id !== 'account'
  const invalidDensity =
    id === 'mass' && (!Number.isFinite(Number(density)) || Number(density) <= 0)
  const path = endpoint(id, Number(density))
  useEffect(
    () => () => {
      controller.current?.abort()
    },
    []
  )

  function cancel() {
    controller.current?.abort()
    setBusy(false)
  }
  function reset() {
    cancel()
    setResult(undefined)
    setProblem('')
    if (panel === 'Response') setPanel('Python')
  }
  function choose(input?: File) {
    reset()
    setFile(input)
  }
  const invalidFile =
    upload && file && (!/\.st(e)?p$/i.test(file.name) || !file.size)
  async function run() {
    if (token === undefined || busy || invalidFile || invalidDensity) return
    const request = new AbortController()
    controller.current = request
    setBusy(true)
    setProblem('')
    if (!result?.pending) setResult(undefined)
    try {
      const client = createKCClient(token, undefined, {
        signal: request.signal,
        cache: 'no-store',
      })
      const value = await runRecipe(
        client,
        id,
        Number(density),
        file ?? sample,
        result?.pending
      )
      if (request.signal.aborted) return
      if (value instanceof Error) {
        setProblem(value.message)
        return
      }
      setResult(value)
      setPanel('Response')
    } catch {
      if (!request.signal.aborted)
        setProblem('Cannot reach Zoo. Check your connection and try again.')
    } finally {
      if (!request.signal.aborted) setBusy(false)
    }
  }
  const tabs: Panel[] = ['Python', 'TypeScript', 'Response']
  const preview = upload && (!file || !!result?.stl)
  return (
    <>
      <div className={styles.endpoint}>
        <span className={styles.method} data-method={upload ? 'POST' : 'GET'}>
          {upload ? 'POST' : 'GET'}
        </span>
        <code title={host + path}>{path}</code>
        {result?.pending && !busy && (
          <button type="button" className={styles.control} onClick={reset}>
            Start over
          </button>
        )}
        {busy ? (
          <button type="button" className={styles.control} onClick={cancel}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className={styles.primary}
            onClick={() => void run()}
            disabled={token === undefined || !!invalidFile || invalidDensity}
          >
            <CustomIcon name="play" className="h-4 w-4" aria-hidden />
            {result?.pending ? 'Check status' : 'Run'}
          </button>
        )}
      </div>
      {upload && (
        <div
          className={styles.row}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            if (busy) return
            const dropped = event.dataTransfer.files
            if (dropped.length === 1) choose(dropped[0])
            else setProblem('Drop one STEP file at a time.')
          }}
        >
          <input
            type="file"
            aria-label="STEP file"
            accept=".step,.stp"
            hidden
            ref={filePicker}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) choose(picked)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            disabled={busy}
            className={styles.control}
            onClick={() => filePicker.current?.click()}
          >
            <CustomIcon
              name="folder"
              className="h-4 w-4 shrink-0"
              aria-hidden
            />
            Choose STEP
          </button>
          <span className="truncate">{file?.name ?? 'mount.step'}</span>
          {file ? (
            <button
              type="button"
              disabled={busy}
              className={styles.control}
              onClick={() => choose()}
            >
              Use sample
            </button>
          ) : (
            <Download blob={sample} name="mount.step" label="Download sample" />
          )}
          {id === 'mass' && (
            <label className={styles.row}>
              Density{' '}
              <input
                aria-label="Density in kg per cubic meter"
                type="number"
                step="any"
                min="0"
                value={density}
                disabled={busy}
                onChange={(e) => {
                  reset()
                  setDensity(e.target.value)
                }}
              />
              kg/m³
            </label>
          )}
        </div>
      )}
      {token === undefined ? (
        <p className="m-0 text-xs text-2">Sign in to run requests.</p>
      ) : (
        <p className="m-0 text-xs text-2">
          {result?.pending
            ? 'Check status retrieves the current job without uploading the file again.'
            : upload
              ? 'Run sends this STEP file to Zoo using your account. API charges may apply.'
              : 'Check your signed-in Zoo session. Only your name and ID are shown.'}
        </p>
      )}
      {invalidFile && (
        <span role="alert">Choose a nonempty STEP or STP file.</span>
      )}
      {invalidDensity && (
        <span role="alert">Enter a positive material density.</span>
      )}
      {problem && (
        <div role="alert" className={styles.error}>
          {problem}
        </div>
      )}
      {busy && <div role="status">Waiting for Zoo...</div>}
      <div
        className={styles.body}
        data-preview={preview}
        data-response={panel === 'Response'}
      >
        <div className={styles.stack}>
          <div
            role="group"
            aria-label="Code and response"
            className={styles.row}
          >
            {tabs.map((name) => (
              <button
                type="button"
                key={name}
                className={styles.tab}
                aria-pressed={name === panel}
                onClick={() => setPanel(name)}
              >
                {name}
              </button>
            ))}
          </div>
          {panel === 'Response' ? (
            result ? (
              <>
                <div className={styles.row} role="status">
                  <span className={styles.method} data-method="GET">
                    HTTP {result.status}
                  </span>
                  <strong>{result.summary}</strong>
                  {output && (
                    <Download
                      name={
                        file
                          ? file.name.replace(/\.st(e)?p$/i, '.stl')
                          : 'mount.stl'
                      }
                      blob={output}
                      label="Download STL"
                    />
                  )}
                </div>
                <Code
                  key={result.json}
                  text={result.json}
                  language="response"
                />
              </>
            ) : (
              <p className="m-0 text-xs text-2">
                Run the request to see the response.
              </p>
            )
          ) : (
            <>
              <Code
                language={panel}
                key={panel + path}
                text={exampleCode(panel, id, Number(density), host)}
              />
              <span className="text-xs text-2">
                {panel === 'Python' ? 'Python 3' : 'Node.js 24+ (.mts)'} · Set{' '}
                <code>ZOO_API_TOKEN</code>
                {upload
                  ? ' and pass the STEP path as the first argument or use mount.step.'
                  : '.'}
              </span>
            </>
          )}
        </div>
        {preview && <ModelPreview stl={result?.stl} sample={!file} />}
      </div>
    </>
  )
}

export function PlaygroundArea({ targets }: { targets: Playgrounds }) {
  useSignals()
  const { registry } = useApp()
  const auth = registry.required(authService)
  const user = auth.user.value
  return (
    <Playground
      key={user?.id}
      token={user ? auth.token.value : undefined}
      targets={targets}
    />
  )
}

function Playground({
  token,
  targets,
}: {
  token?: string
  targets: Playgrounds
}) {
  useSignals()
  const [file, setFile] = useState<File>()
  const [selection] = useState(() =>
    signal<(typeof recipes)[number]>(recipes[0])
  )
  useEffect(() => targets.attach(selection), [targets, selection])
  const item = selection.value
  return (
    <div
      className={styles.area}
      data-reading-surface
      onFocusCapture={() => targets.focus(selection)}
      onPointerDownCapture={() => targets.focus(selection)}
    >
      <AreaMenu>
        <External href={docs + 'api'}>API docs</External>
      </AreaMenu>
      <div className={styles.content}>
        <div className={styles.row}>
          <select
            aria-label="Recipe"
            value={item.id}
            onChange={(event) => {
              const next = recipes.find((r) => r.id === event.target.value)
              if (next) selection.value = next
            }}
          >
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-2">
            {item.method === 'CLI' ? 'Terminal' : host}
          </span>
        </div>
        {item.id === 'export' ? (
          <ExportKcl />
        ) : (
          <Request
            key={item.id}
            id={item.id}
            token={token}
            file={file}
            setFile={setFile}
          />
        )}
      </div>
    </div>
  )
}
