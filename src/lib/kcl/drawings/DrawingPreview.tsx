import { signal } from '@preact/signals-core'
import env, { readEnginePool } from '@src/env'
import { useApp } from '@src/lib/boot'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createSceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { coreKclExecutionInputDefinitions } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { basicSetup, EditorView } from 'codemirror'
import { kcl } from '@kittycad/codemirror-lang-kcl'
import { editorTheme } from '@src/editor/plugins/theme'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'
import type { ResolvedTheme } from '@src/lib/theme'
import { ActionButton } from '@src/components/ActionButton'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import styles from './DrawingPreview.module.css'
import { useEffect, useRef, useState } from 'react'
import { SheetCanvas } from '@src/lib/kcl/drawings/DrawingsView'
import { exampleFiles, snapshot } from '@src/lib/kcl/drawings/example'
import { type Layout, readLayout } from '@src/lib/kcl/drawings/layout'
import {
  type DrawingSheet,
  getDrawingSheets,
} from '@src/lib/kcl/drawings/sheets'

interface Result {
  sheet: DrawingSheet
  layout: Layout
}

function Code({
  theme,
  source,
  onChange,
}: {
  theme: ResolvedTheme
  source: string
  onChange: (text: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const initial = useRef({ source, theme })
  const change = useRef(onChange)
  change.current = onChange
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      doc: initial.current.source,
      extensions: [
        basicSetup,
        EditorView.contentAttributes.of({ 'aria-label': 'KCL source' }),
        kcl(),
        editorTheme[initial.current.theme],
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) change.current(update.state.doc.toString())
        }),
      ],
    })
    return () => editor.destroy()
  }, [])
  return <div className={styles.code} ref={host} />
}

export default function DrawingPreview() {
  const input = useRef<HTMLInputElement>(null)
  const theme = useResolvedTheme()
  const [version, increment] = useState(0)
  const app = useApp()
  const token = app.auth.useToken()
  const [files, edit] = useState(exampleFiles)
  const [request, submit] = useState({ files: exampleFiles })
  const [active, setActive] = useState('/main.kcl')
  const [result, display] = useState<Result>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Loading KCL')
  const [editing, setEditing] = useState(false)
  async function loadProject(file: File) {
    try {
      const data: unknown = JSON.parse(await file.text())
      if (!data || typeof data !== 'object' || !('main.kcl' in data)) {
        return setError('Choose a JSON object with a main.kcl file.')
      }
      const next = new Map<string, string>()
      for (const [name, source] of Object.entries(data)) {
        if (typeof source !== 'string' || !/^[^/\\]+\.kcl$/.test(name)) {
          return setError('The project must contain only KCL files.')
        }
        next.set(`/${name}`, source)
      }
      increment((value) => value + 1)
      edit(next)
      setActive('/main.kcl')
      setEditing(true)
      setError('')
      setStatus('Check the code, then render the project')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Invalid project')
    }
  }
  const pool = readEnginePool()
  useEffect(() => {
    const abort = new AbortController()
    const { signal: lifetime } = abort
    async function render() {
      setError('')
      display(undefined)
      setStatus('Reading KCL')
      const sources = snapshot(request.files)
      const wasm = app.registry.get(wasmPromiseFacet)
      if (!wasm) return new Error('Studio could not load its KCL runtime.')
      const nativeSettings = createSceneExecutionSettings(
        () => app.settings.current.peek(),
        signal(coreKclExecutionInputDefinitions)
      )
      // Keep KCL in this build's Wasm. Only modeling commands go to the preview pool.
      const configuration = nativeSettings.configuration.peek()
      const inputs = {
        ...configuration,
        settings: {
          ...configuration.settings,
          modeling: {
            ...configuration.settings?.modeling,
            execute_kcl_on_engine: false,
          },
        },
      }
      const local = await evaluateVariables(sources, wasm, inputs, lifetime)
      if (local instanceof Error) {
        return local
      }
      lifetime.throwIfAborted()
      const [sheet] = getDrawingSheets(local.variables)
      const layout = sheet && readLayout(local.variables[`${sheet.name}Layout`])
      if (!layout) {
        return new Error(
          'Declare a sheet and a matching Layout record in main.kcl.'
        )
      }
      display({ sheet, layout })
      if (!layout.views.length || !pool) {
        setStatus('Layout only')
        return
      }
      if (!token) {
        setStatus('Sign in to Studio to project geometry')
        return
      }
      if (
        !env().VITE_KITTYCAD_WEBSOCKET_URL?.startsWith('wss://api.dev.zoo.dev/')
      ) {
        return new Error('Use a preview pool on the development API.')
      }
      setStatus(`Connecting to ${pool}`)
      const scene = await openKclGeometryExecution({
        wasm,
        settings: app.settings,
        nativeSettings,
        token,
        size: { width: 256, height: 256 },
        signal: lifetime,
        kclVersion: '4.0-preview',
        onDisconnect: (error) => {
          if (!lifetime.aborted) {
            setError(error.message)
          }
        },
      })
      if (scene instanceof Error) {
        return scene
      }
      lifetime.addEventListener(
        'abort',
        () => {
          void scene.dispose()
        },
        { once: true }
      )
      try {
        lifetime.throwIfAborted()
        setStatus(`Projecting ${layout.views.length} sections`)
        const output = await scene.runtime.execute(sources, inputs)
        lifetime.throwIfAborted()
        const projected = readLayout(output.variables[`${sheet.name}Layout`])
        if (!projected || projected.warnings.length) {
          return new Error(
            projected?.warnings.join(' • ') || 'Missing projections'
          )
        }
        display({ sheet, layout: projected })
        const count = projected.views.reduce(
          (n, p) => n + (p.cut.annotations?.length ?? 0),
          0
        )
        setStatus(
          `${pool} · ${projected.views.length} sections · ${count} annotations`
        )
      } finally {
        await scene.dispose()
      }
    }
    function fail(reason: unknown) {
      if (!lifetime.aborted) {
        setStatus('Projection unavailable')
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
    void render().then((reason) => {
      if (reason instanceof Error) fail(reason)
    }, fail)
    return () => abort.abort()
  }, [app, request, token, pool])
  return (
    <div className={styles.preview}>
      <AreaMenu persistent>
        <ActionButton
          Element="button"
          size="sm"
          variant="secondary"
          aria-pressed={editing}
          onClick={() => setEditing((v) => !v)}
        >
          <CustomIcon aria-hidden="true" name="code" />
          {editing ? 'Hide KCL' : 'Edit KCL'}
        </ActionButton>
      </AreaMenu>
      <header className={styles.toolbar}>
        <span className={styles.badge}>
          {version === 0 ? 'Synthetic tooling' : 'Imported project'} · ANSI B
        </span>
        <output className="min-w-0 flex-1 truncate text-xs" title={status}>
          {status}
        </output>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json"
          aria-label="Import drawing bundle"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void loadProject(file)
          }}
        />
        <ActionButton
          Element="button"
          size="sm"
          variant="secondary"
          onClick={() => input.current?.click()}
        >
          Open bundle
        </ActionButton>
        <ActionButton
          Element="button"
          size="sm"
          variant="primary"
          onClick={() => submit({ files })}
        >
          {files === request.files ? 'Render' : 'Render changes'}
        </ActionButton>
      </header>
      {error && (
        <div
          role="alert"
          className="max-h-24 overflow-auto bg-2 px-4 py-2 text-sm"
        >
          {error}
        </div>
      )}
      <div className={styles.body}>
        {editing && (
          <aside className={styles.editor}>
            <select
              aria-label="KCL file"
              value={active}
              onChange={(e) => setActive(e.target.value)}
            >
              {Array.from(files.keys())
                .sort((a, b) =>
                  a === '/main.kcl'
                    ? -1
                    : b === '/main.kcl'
                      ? 1
                      : a.localeCompare(b)
                )
                .map((path) => (
                  <option value={path} key={path}>
                    {path.slice(1)}
                  </option>
                ))}
            </select>
            <Code
              key={[active, theme, version].join(':')}
              source={files.get(active) ?? ''}
              theme={theme}
              onChange={(source) =>
                edit((current) => new Map(current).set(active, source))
              }
            />
            <small>
              Changes stay in this tab. Render sends modeling commands to the
              development engine.
            </small>
          </aside>
        )}
        <section className="min-h-0 min-w-0 flex-1">
          {result && (
            <SheetCanvas sheet={result.sheet} layout={result.layout} />
          )}
        </section>
      </div>
    </div>
  )
}
