import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch'
import { basicSetup, EditorView } from 'codemirror'
import { kcl } from '@kittycad/codemirror-lang-kcl'
import { editorTheme } from '@src/editor/plugins/theme'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'
import { Themes, type ResolvedTheme } from '@src/lib/theme'
import { bundle, readBundle } from '@src/lib/toolingDrawings/bundle'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { DrawingRulers } from '@src/lib/kcl/drawings/DrawingRulers'
import { pixelsPerUnit } from '@src/lib/kcl/drawings/rulers'
import { sample } from '@src/lib/toolingDrawings/sample'
import { buildRevision, type Revision } from '@src/lib/toolingDrawings/revision'
import {
  editSheet,
  type Edit,
  type Pair,
  type Point,
  type Sources,
} from '@src/lib/toolingDrawings/document'
import {
  Border,
  PairArt,
  type Selection,
} from '@src/lib/toolingDrawings/SheetArt'
import { reportRejection } from '@src/lib/trap'
import styles from './Review.module.css'

function saveSvg(svg: SVGSVGElement, name: string) {
  const clean = svg.cloneNode(true)
  if (!(clean instanceof SVGSVGElement)) return
  for (const target of clean.querySelectorAll('[data-ui]')) target.remove()
  download(
    new Blob([new XMLSerializer().serializeToString(clean)], {
      type: 'image/svg+xml',
    }),
    name + '.svg'
  )
}

const px = pixelsPerUnit('mm')
function download(file: Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(file)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
async function downloadSources(revision: Revision, pair?: Pair) {
  download(
    await bundle(revision, pair),
    pair ? pair.file.replace(/\.kcl$/, '.zip') : 'tooling-layout.zip'
  )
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

export default function ToolingArea() {
  useSignals()
  const { auth, registry } = useApp()
  const theme = useResolvedTheme()
  const loggedIn = auth.useAuthState().matches('loggedIn')
  const wasm = registry.get(wasmPromiseFacet)
  const settings = registry.optional(kclExecutionSettingsService)?.configuration
    .value
  if (!loggedIn) return <p>Sign in to Studio to open the drawing.</p>
  if (!wasm || !settings) return <p>Studio could not load its KCL runtime.</p>
  return <Review wasm={wasm} settings={settings} theme={theme} />
}

export function Review({
  theme = Themes.Dark,
  wasm,
  settings,
}: {
  theme?: ResolvedTheme
  wasm: Promise<ModuleType>
  settings: object
}) {
  const [revision, setRevision] = useState<Revision>()
  const [file, setFile] = useState('')
  const [reset, setReset] = useState(0)
  const [draft, setDraft] = useState(sample)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<Record<number, string>>({})
  const [selected, select] = useState<Selection>({ index: 0, side: 'cutAt' })
  const [highlight, setHighlight] = useState(false)
  const [depth, setDepth] = useState<number>()
  const [move, setMove] = useState<Point>()
  const [collapsed, setCollapsed] = useState(false)
  const drag = useRef<
    | {
        id: number
        selection: Selection
        x: number
        y: number
        at: Point
        next?: Point
      }
    | undefined
  >(undefined)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | undefined>(undefined)
  const undo = useRef<Sources[]>([])
  const viewport = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const transform = useRef<ReactZoomPanPinchRef>(null)
  const drawing = revision?.drawing
  const pair = drawing?.pairs[selected.index]
  const dirty = draft !== revision?.sources
  const locked = pending || dirty
  const onStatus = useCallback((index: number, value: string) => {
    setStatus((prev) =>
      prev[index] === value ? prev : { ...prev, [index]: value }
    )
  }, [])
  const projectError = drawing?.pairs
    .map((_, i) => status[i])
    .find((s) => s && s !== 'Projecting')
  const projecting = drawing?.pairs.some((_, i) => status[i] !== '')
  const ready = !locked && !projecting && !move && depth === undefined

  async function render(sources: Sources, back = false) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setPending(true)
    setError('')
    try {
      const next = await buildRevision(
        sources,
        wasm,
        settings,
        signal,
        revision
      )
      signal.throwIfAborted()
      if (next instanceof Error) {
        setError(next.message)
        return
      }
      if (back) undo.current.pop()
      else if (revision && sources !== revision.sources)
        undo.current = [...undo.current.slice(-19), revision.sources]
      if (selected.index >= next.drawing.pairs.length)
        select({ index: 0, side: 'cutAt' })
      setRevision(next)
      setDraft(sources)
    } catch (e) {
      if (!signal.aborted) setError(String(e))
    } finally {
      if (!signal.aborted) {
        setDepth(undefined)
        setMove(undefined)
        setPending(false)
      }
    }
  }
  const initialize = useRef(render)
  useEffect(() => {
    void initialize.current(sample)
    return () => request.current?.abort()
  }, [])

  async function openBundle(file: File) {
    if (locked || !revision) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      const next = await readBundle(file, revision.sources)
      if (controller.signal.aborted) return
      if (next instanceof Error) {
        setError(next.message)
        setPending(false)
        return
      }
      await render(next)
    } catch {
      if (!controller.signal.aborted) {
        setError(
          'Could not read the file. Choose an exported pair or project ZIP.'
        )
        setPending(false)
      }
    }
  }

  async function commit(selection: Selection, edit: Edit) {
    if (!revision || locked) return
    const owner = request.current
    const runtime = await wasm
    if (owner?.signal.aborted || owner !== request.current) return
    const next = editSheet(
      revision.sources,
      runtime,
      selection.index,
      revision.drawing.pairs[selection.index],
      edit
    )
    if (next instanceof Error) {
      setError(next.message)
      setMove(undefined)
      setDepth(undefined)
      return
    }
    await render(next)
  }
  const width = drawing?.width ?? 0,
    height = drawing?.height ?? 0
  const fit = useCallback(
    (p?: Pair, duration = 160) => {
      const el = viewport.current
      if (!el || !width || !height) return
      const w = el.clientWidth - 24,
        h = el.clientHeight - 24
      const min = p
        ? Math.min(p.endAt[0] - 23 * p.scale, p.cutAt[0] - 73 * p.scale)
        : 0
      const max = p
        ? Math.max(p.endAt[0] + 23 * p.scale, p.cutAt[0] + 89 * p.scale)
        : width
      const cx = (min + max) / 2
      const cy = p ? (p.endAt[1] + p.cutAt[1]) / 2 : height / 2
      const dy = p ? Math.abs(p.endAt[1] - p.cutAt[1]) + 61 * p.scale : height
      const scale = Math.min((w - 32) / (max - min), (h - 32) / dy) / px
      transform.current
        ?.setTransform(
          w / 2 - cx * px * scale,
          24 + h / 2 - cy * px * scale,
          scale,
          duration
        )
        .catch(reportRejection)
    },
    [width, height]
  )
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const observer = new ResizeObserver(() => fit(undefined, 0))
    observer.observe(el)
    return () => observer.disconnect()
  }, [fit])
  function choose(selection: Selection) {
    select(selection)
    setHighlight(true)
  }
  function pick(e: PointerEvent<SVGGElement>, selection: Selection) {
    if (
      !drawing ||
      locked ||
      e.button !== 0 ||
      drag.current ||
      depth !== undefined
    )
      return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    choose(selection)
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      selection,
      at: drawing.pairs[selection.index][selection.side],
    }
  }
  function dragging(e: PointerEvent<SVGSVGElement>) {
    const from = drag.current
    if (!from || e.pointerId !== from.id || !pair) return
    const dx = e.clientX - from.x,
      dy = e.clientY - from.y
    if (!from.next && Math.hypot(dx, dy) < 3) return
    const mm = width / e.currentTarget.getBoundingClientRect().width
    const padX = (from.selection.side === 'endAt' ? 21 : 65) * pair.scale + 10
    const padY = (from.selection.side === 'endAt' ? 18 : 21) * pair.scale + 10
    from.next = [
      Math.min(width - padX, Math.max(padX, from.at[0] + dx * mm)),
      Math.min(height - padY, Math.max(padY, from.at[1] + dy * mm)),
    ]
    setMove(from.next)
  }
  function drop(e: PointerEvent<SVGSVGElement>) {
    const from = drag.current
    if (!from || from.id !== e.pointerId) return
    drag.current = undefined
    if (from.next)
      void commit(from.selection, { field: from.selection.side, at: from.next })
  }

  if (!revision || !drawing || !pair)
    return (
      <div className="grid h-full place-items-center text-sm" role="status">
        {error || 'Preparing the tooling sheet...'}
      </div>
    )
  const current = revision.assemblies[selected.index]
  const activeFile = file || 'main.kcl'
  function changeDepth(value: number) {
    if (value === pair?.depth) setDepth(undefined)
    else void commit(selected, { field: 'depth', value })
  }
  return (
    <div className={styles.review}>
      <div className={styles.toolbar}>
        <span className={styles.badge}>Synthetic GLB · Model GD&T</span>
        <div className="flex-1" />
        <ActionButton
          Element="button"
          size="sm"
          variant="ghost"
          title="Undo last drawing edit"
          disabled={locked || !undo.current.length}
          onClick={() => {
            const last = undo.current.at(-1)
            if (last) void render(last, true)
          }}
        >
          <CustomIcon aria-hidden="true" name="arrowRotateLeft" />
          Undo
        </ActionButton>
        <AreaMenu persistent>
          <ActionButton
            Element="button"
            size="sm"
            variant="secondary"
            aria-pressed={!!file}
            disabled={pending || dirty}
            onClick={() => {
              setFile(file ? '' : 'main.kcl')
              setCollapsed(false)
            }}
          >
            <CustomIcon aria-hidden="true" name="code" />
            {file ? 'Views' : 'Edit KCL'}
          </ActionButton>
        </AreaMenu>
        <input
          ref={input}
          hidden
          type="file"
          accept=".zip"
          aria-label="Import drawing ZIP"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void openBundle(file)
          }}
        />
        <ActionButton
          Element="button"
          size="sm"
          variant="secondary"
          disabled={locked}
          onClick={() => input.current?.click()}
          title="Load KCL from a pair or project ZIP"
        >
          Import ZIP
        </ActionButton>
        <ActionButton
          Element="button"
          size="sm"
          variant="secondary"
          disabled={!ready}
          onClick={() => void downloadSources(revision).catch(reportRejection)}
          title="Download all KCL modules and GLBs"
        >
          <CustomIcon aria-hidden="true" name="download" />
          Project
        </ActionButton>
        <ActionButton
          Element="button"
          size="sm"
          variant="primary"
          disabled={!ready}
          onClick={() =>
            svg.current &&
            saveSvg(svg.current, 'Tooling layout - mesh reference')
          }
        >
          <CustomIcon aria-hidden="true" name="exportFile" />
          Export SVG
        </ActionButton>
      </div>
      <div className={styles.body}>
        {file ? (
          <aside className={styles.source}>
            <div className={styles.bar}>
              <select
                aria-label="KCL file"
                value={activeFile}
                disabled={pending}
                onChange={(e) => setFile(e.currentTarget.value)}
              >
                {[
                  'main.kcl',
                  'border.kcl',
                  ...Object.keys(draft).filter(
                    (n) => n !== 'main.kcl' && n !== 'border.kcl'
                  ),
                ].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <ActionButton
                Element="button"
                size="sm"
                variant="secondary"
                disabled={pending || !dirty}
                onClick={() => {
                  setDraft(revision.sources)
                  setError('')
                  setReset((r) => r + 1)
                }}
              >
                Discard
              </ActionButton>
              <ActionButton
                Element="button"
                size="sm"
                variant="secondary"
                disabled={pending || !dirty}
                onClick={() => void render(draft)}
              >
                Run KCL
              </ActionButton>
            </div>
            <div className="min-h-0 flex-1" inert={pending}>
              <Code
                key={
                  theme +
                  ':' +
                  file +
                  ':' +
                  reset +
                  ':' +
                  revision.sources[file]
                }
                theme={theme}
                source={draft[activeFile]}
                onChange={(text) =>
                  setDraft((old) => ({ ...old, [activeFile]: text }))
                }
              />
            </div>
            <div className={styles.bar}>
              Edits stay in this Area. Download Project to keep them.
            </div>
          </aside>
        ) : (
          !collapsed && (
            <aside className={styles.panel}>
              <div className={styles.bar}>
                <strong>Drawing views</strong>
                <span className="text-2">{drawing.pairs.length * 2}</span>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="ghost"
                  iconOnly
                  className="ml-auto"
                  onClick={() => setCollapsed(true)}
                  title="Hide views"
                >
                  <CustomIcon aria-hidden="true" name="arrowShortLeft" />
                </ActionButton>
              </div>
              <nav className={styles.tree} aria-label="Drawing views">
                {drawing.pairs.map((p, index) => (
                  <div key={index}>
                    <ActionButton
                      Element="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-pressed={
                        index === selected.index && selected.side === 'endAt'
                      }
                      onClick={() => choose({ index, side: 'endAt' })}
                      onDoubleClick={() => fit(p)}
                    >
                      <CustomIcon aria-hidden="true" name="circle" />
                      {p.name}
                    </ActionButton>
                    <ActionButton
                      Element="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-pressed={
                        index === selected.index && selected.side === 'cutAt'
                      }
                      onClick={() => choose({ index, side: 'cutAt' })}
                      onDoubleClick={() => fit(p)}
                    >
                      <span className={styles.branch} />
                      <span className={styles.hatch} /> Section {p.letter}-
                      {p.letter}
                    </ActionButton>
                  </div>
                ))}
              </nav>
              <section>
                <div className={styles.row}>
                  <strong>
                    {selected.side === 'endAt'
                      ? pair.name
                      : 'Section ' + pair.letter + '-' + pair.letter}
                  </strong>
                  <ActionButton
                    Element="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => fit(pair)}
                  >
                    Focus pair
                  </ActionButton>
                </div>
                <div className={styles.row}>
                  <ActionButton
                    Element="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setFile(pair.file)}
                    disabled={locked}
                  >
                    <CustomIcon aria-hidden="true" name="code" />
                    {pair.file}
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    size="sm"
                    variant="secondary"
                    disabled={!ready}
                    title="Download KCL view pair, helper and GLB"
                    onClick={() =>
                      void downloadSources(revision, pair).catch(
                        reportRejection
                      )
                    }
                  >
                    Export pair
                  </ActionButton>
                </div>
                <label className={styles.row}>
                  Cut position
                  <input
                    aria-label="Cut position"
                    type="range"
                    min="1"
                    max="99"
                    disabled={locked}
                    value={depth ?? pair.depth}
                    onChange={(e) => {
                      setDepth(Number(e.currentTarget.value))
                      setHighlight(true)
                    }}
                    onPointerDown={(e) =>
                      e.currentTarget.setPointerCapture(e.pointerId)
                    }
                    onPointerUp={(e) =>
                      changeDepth(Number(e.currentTarget.value))
                    }
                    onPointerCancel={() => setDepth(undefined)}
                    onKeyUp={(e) => changeDepth(Number(e.currentTarget.value))}
                    onBlur={(e) => {
                      if (depth !== undefined && !pending)
                        changeDepth(Number(e.currentTarget.value))
                    }}
                  />
                  <span className="w-8 tabular-nums">
                    {depth ?? pair.depth}%
                  </span>
                </label>
                <div className={styles.row}>
                  <label>
                    <input
                      type="checkbox"
                      checked={pair.hatch}
                      disabled={locked}
                      onChange={(e) =>
                        void commit(selected, {
                          field: 'hatch',
                          value: e.target.checked,
                        })
                      }
                    />
                    Hatching
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={pair.annotations}
                      disabled={locked}
                      onChange={(e) =>
                        void commit(selected, {
                          field: 'annotations',
                          value: e.target.checked,
                        })
                      }
                    />
                    GD&amp;T
                  </label>
                  <select
                    aria-label="Pair scale"
                    disabled={locked}
                    value={pair.scale}
                    onChange={(e) =>
                      void commit(selected, {
                        field: 'scale',
                        value: Number(e.target.value),
                      })
                    }
                  >
                    {[...new Set([0.5, 0.75, 1, 1.25, pair.scale])].map((n) => (
                      <option key={n} value={n}>
                        {n * 100}%
                      </option>
                    ))}
                  </select>
                </div>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  className="justify-center"
                  disabled={locked}
                  onClick={() => setFile('border.kcl')}
                >
                  Edit title block &amp; revisions
                </ActionButton>
              </section>
            </aside>
          )
        )}
        <div ref={viewport} className={styles.viewport}>
          <TransformWrapper
            ref={transform}
            minScale={0.05}
            maxScale={8}
            limitToBounds={false}
            centerZoomedOut={false}
            panning={{ excluded: ['projection-hit'] }}
            doubleClick={{ disabled: true }}
          >
            <TransformComponent wrapperClass={styles.canvas}>
              <svg
                ref={svg}
                aria-label="Tooling layout drawing"
                xmlns="http://www.w3.org/2000/svg"
                width={width + 'mm'}
                height={height + 'mm'}
                viewBox={'0 0 ' + width + ' ' + height}
                fill="#152436"
                fontFamily="Arial, sans-serif"
                onPointerMove={dragging}
                onPointerUp={drop}
                onPointerCancel={() => {
                  drag.current = undefined
                  setMove(undefined)
                }}
                onPointerDown={() => setHighlight(false)}
              >
                <Border drawing={drawing} />
                {drawing.pairs.map((p, index) => {
                  const active = selected.index === index
                  const shown = active
                    ? {
                        ...p,
                        depth: depth ?? p.depth,
                        ...(move ? { [selected.side]: move } : {}),
                      }
                    : p
                  return (
                    <PairArt
                      key={index}
                      pair={shown}
                      built={revision.assemblies[index]}
                      index={index}
                      selected={active && highlight ? selected.side : undefined}
                      onPick={pick}
                      onStatus={onStatus}
                    />
                  )
                })}
              </svg>
            </TransformComponent>
            <DrawingRulers sheet={drawing.sheet} />
          </TransformWrapper>
          {collapsed && !file && (
            <ActionButton
              Element="button"
              size="sm"
              variant="secondary"
              className={styles.show}
              onClick={() => setCollapsed(false)}
            >
              Show views
            </ActionButton>
          )}
          {(error || projectError) && (
            <div className={styles.error} role="alert">
              {error || projectError}
              <ActionButton
                Element="button"
                size="sm"
                variant="secondary"
                aria-label="Dismiss error"
                onClick={() => setError('')}
              >
                <CustomIcon aria-hidden="true" name="close" />
              </ActionButton>
            </div>
          )}
        </div>
      </div>
      <footer>
        <span className={styles.notice}>Approximate mesh · Reference only</span>
        <span className={styles.info}>
          {drawing.sheet.size} · {drawing.pairs.length} GLBs ·{' '}
          {current.model.triangles.toLocaleString()} triangles in selection
        </span>
        <span className="flex-1" role="status">
          {pending
            ? 'Evaluating KCL...'
            : dirty
              ? 'Unapplied edits'
              : projecting && !projectError
                ? 'Projecting...'
                : ''}
        </span>
        <ActionButton
          Element="button"
          size="sm"
          variant="ghost"
          iconOnly
          aria-label="Zoom out"
          onClick={() =>
            void transform.current?.zoomOut().catch(reportRejection)
          }
        >
          -
        </ActionButton>
        <ActionButton
          Element="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setHighlight(false)
            fit()
          }}
        >
          Fit sheet
        </ActionButton>
        <ActionButton
          Element="button"
          size="sm"
          variant="ghost"
          iconOnly
          aria-label="Zoom in"
          onClick={() =>
            void transform.current?.zoomIn().catch(reportRejection)
          }
        >
          +
        </ActionButton>
      </footer>
    </div>
  )
}
