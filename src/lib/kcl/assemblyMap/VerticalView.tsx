import { createAssemblySession } from '@src/lib/kcl/exploded/session'
import { ExplodedView } from '@src/lib/kcl/assemblyMap/ExplodedView'
import { listProjectCardClassNames } from '@src/lib/designAreas/libraryListStyles'
import { Menu, Portal } from '@headlessui/react'
import {
  CopyTextButton,
  ProjectCard,
  type ProjectCardClassNames,
} from '@kittycad/ui-components'
import type { ReadonlySignal, Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalRendererLoading } from '@src/clientSideScene/localRenderer/LocalRendererLoading'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { AssemblyPath } from '@src/lib/kcl/assemblyMap/AssemblyPath'
import { AssemblyError } from '@src/lib/kcl/assemblyMap/AssemblyError'
import Loading from '@src/components/Loading'
import { LayoutPanelHeader } from '@src/components/layout/Panel'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { StatusBarFrame } from '@src/lib/statusBar/StatusBar'
import { ThumbnailProgress } from '@src/components/ProjectThumbnailProgress'
import { AreaMenu, AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { Toggle } from '@src/components/Toggle/Toggle'
import type { PartPreviewStatus } from '@src/lib/kcl/assemblyMap/partPreview'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type {
  ExecutionResult,
  Executor,
  ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import styles from './VerticalView.module.css'
import {
  verticalLayout,
  sameAssemblyScene,
  fitVertical,
  type VerticalResult,
  type VerticalState,
  verticalRows,
} from '@src/lib/kcl/assemblyMap/vertical'

type Card = ReturnType<typeof verticalRows>[number]['cards'][number]
type Navigation = {
  state: Signal<VerticalState>
  scroll: RefObject<{ left: number; top: number } | null>
}

export function VerticalView({
  active,
  automatic,
  executor,
  capability,
  result,
  state,
  scroll,
}: Navigation & {
  active: boolean
  automatic?: () => boolean
  executor: Executor
  capability: ExecutorCapability
  result: ReadonlySignal<ExecutionResult<VerticalResult>>
}) {
  useSignals()
  const { data, error } = result.value
  useEffect(() => {
    if (!active) return
    const release = acquireAutomaticExecution(executor, capability, automatic)
    const initial = executor.result(capability).peek()
    if (!initial.completed && !initial.running) void executor.run(capability)
    return release
  }, [active, automatic, executor, capability])
  if (!active) return null
  return (
    <VerticalContent
      data={data}
      error={error}
      retry={() => void executor.run(capability)}
      state={state}
      scroll={scroll}
    />
  )
}

export function VerticalContent({
  data,
  error,
  retry,
  state,
  scroll,
}: Navigation & {
  data?: VerticalResult
  error?: Error
  retry: () => void
}) {
  if (error)
    return (
      <div className="grid h-full overflow-auto place-items-center p-2">
        <AssemblyError
          title="Couldn’t read imports"
          error={error}
          retry={retry}
        />
      </div>
    )
  if (!data)
    return (
      <div
        role="status"
        className="grid h-full overflow-auto place-items-center"
      >
        <Loading isDummy isCompact>
          Reading imports…
        </Loading>
      </div>
    )
  return <Explorer data={data} state={state} scroll={scroll} />
}

const cardClasses: ProjectCardClassNames = {
  ...listProjectCardClassNames,
  thumbnailFrame: `${listProjectCardClassNames.thumbnailFrame} ${styles.frame}`,
  thumbnail: 'pointer-events-none',
  body: `${listProjectCardClassNames.body} ${styles.body}`,
  title: `${listProjectCardClassNames.title} truncate`,
}

function PartCard({
  viewport,
  card,
  data,
  expanded,
  choose,
  inspect,
  show,
  close,
}: {
  viewport: RefObject<HTMLDivElement | null>
  card: Card
  data: VerticalResult
  expanded: boolean
  choose: () => void
  inspect: boolean
  show: () => void
  close: () => void
}) {
  const { load } = data
  const count = card.imports.length
  const ref = useRef<HTMLLIElement>(null)
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const message = card.error || (card.sourceOnly ? 'Source only' : undefined)
  useEffect(() => {
    const node = ref.current
    setUrl(undefined)
    setFailed(false)
    if (!node || message) return
    let url: string | undefined
    let request: AbortController | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.at(-1)?.isIntersecting) {
          request?.abort()
          request = undefined
          return
        }
        if (request) return
        request = new AbortController()
        const { signal } = request
        load(card.path, signal, card.annotations)
          .then((image) => {
            if (signal.aborted) return
            observer.disconnect()
            if (!image) return setFailed(true)
            url = URL.createObjectURL(image)
            setUrl(url)
          })
          .catch(() => {
            if (!signal.aborted) setFailed(true)
          })
      },
      { root: viewport.current, rootMargin: '100px' }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      request?.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [load, card.path, card.annotations, message, viewport])
  const image = !failed && !message ? url : undefined
  const fallback = message ?? (failed ? 'No preview' : undefined)
  return (
    <ProjectCard
      rootRef={ref}
      className={styles.card}
      classNames={cardClasses}
      data-expanded={expanded}
      title={card.title + (card.cycle ? ' ↩' : '')}
      titleText={card.name}
      thumbnailUrl={image}
      thumbnailFallback={
        fallback && (
          <span className="p-1 text-xs text-2 break-words">{fallback}</span>
        )
      }
      thumbnailOverlay={!image && !fallback && <ThumbnailProgress />}
      onErrorCapture={(event) => {
        if (event.target instanceof HTMLImageElement) setFailed(true)
      }}
      renderOpenLink={({ className, children }) => (
        <button
          type="button"
          className={`${className} ${styles.open} !min-h-0 m-0 border-0 w-full text-left`}
          title={card.error ?? card.name}
          aria-expanded={count ? expanded : undefined}
          aria-label={card.title}
          onClick={choose}
        >
          {children}
        </button>
      )}
      badges={
        count > 0 && (
          <span
            className={`${styles.count} rounded bg-2 px-1.5 py-0.5 text-[10px] font-medium text-default`}
          >
            {count} {count === 1 ? 'import' : 'imports'}
          </span>
        )
      }
      footer={
        count > 0 &&
        !card.error && (
          <ActionButton
            Element="button"
            type="button"
            tabIndex={0}
            variant="ghost"
            size="sm"
            iconOnly
            className={styles.eye}
            aria-label={`Preview ${card.title}`}
            title="View in 3D"
            onClick={show}
          >
            <CustomIcon name="eyeOpen" className="w-5 h-5" />
          </ActionButton>
        )
      }
      dialogs={
        inspect && (
          <Inspect
            card={card}
            data={data}
            picture={
              image ? <img draggable={false} src={image} alt="" /> : fallback
            }
            close={close}
          />
        )
      }
    />
  )
}

function Inspect({
  picture,
  card,
  data,
  close,
}: {
  picture: ReactNode
  card: Card
  data: VerticalResult
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<PartPreviewStatus>('connecting')
  const [attempt, retry] = useState(0)
  const canRender = !card.error && !card.sourceOnly
  useLayoutEffect(() => {
    ref.current?.showModal()
  }, [])
  useLayoutEffect(() => {
    const container = viewport.current
    if (!canRender || !container) return
    setStatus('connecting')
    return data.openPart(
      card.path,
      container,
      setStatus,
      attempt > 0,
      card.annotations
    )
  }, [data, card.path, card.annotations, canRender, attempt])
  const ready = status === 'ready'
  return (
    <dialog
      className={styles.inspect}
      ref={ref}
      onClose={close}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          event.currentTarget.close()
        }
      }}
      aria-label={card.title}
    >
      <LayoutPanelHeader
        id="assembly-preview"
        icon="model"
        title={
          <span className="block truncate" title={card.title}>
            {card.title}
          </span>
        }
        onClose={() => ref.current?.close()}
        closeButtonProps={{ 'aria-label': 'Close preview', tabIndex: 0 }}
        Menu={
          <Portal.Group target={ref}>
            <HeaderMenu buttonLabel="Preview options">
              <Menu.Item>
                <CopyTextButton
                  className="menuButton"
                  textToCopy={card.name}
                  onCopySuccess={() => toast.success('File name copied')}
                  onCopyError={() => toast.error('Could not copy file name')}
                >
                  Copy file name
                </CopyTextButton>
              </Menu.Item>
            </HeaderMenu>
          </Portal.Group>
        }
      />
      <div className={styles.preview}>
        {!ready && <div className={styles.snapshot}>{picture}</div>}
        <div
          ref={viewport}
          className={styles.model}
          aria-hidden={!ready}
          data-ready={ready}
        />
        {canRender && !ready && !(status instanceof Error) && (
          <LocalRendererLoading
            host={status === 'connecting' ? undefined : status}
          />
        )}
        {status instanceof Error && (
          <div className="absolute inset-x-4 bottom-4 flex max-h-[50%] justify-center overflow-auto">
            <AssemblyError
              title="Couldn’t load 3D"
              error={status}
              retry={() => retry((v) => v + 1)}
            />
          </div>
        )}
      </div>
      <StatusBarFrame
        label="Preview status"
        className="items-center gap-3 px-2 text-xs b-4 bg-2 text-2"
      >
        <span className="truncate" title={card.name}>
          {card.name}
        </span>
        {ready && (
          <span className="hidden shrink-0 sm:inline">
            Drag to rotate · Scroll to zoom
          </span>
        )}
      </StatusBarFrame>
    </dialog>
  )
}

const minimumZoom = 0.1
const clamp = (zoom: number) => Math.min(1.8, Math.max(minimumZoom, zoom))

function Explorer({
  data,
  state,
  scroll,
}: Navigation & { data: VerticalResult }) {
  useSignals()
  const mode = state.value.mode ?? 'tree'
  const [scene, setScene] = useState(data)
  const unchanged = useMemo(() => sameAssemblyScene(scene, data), [scene, data])
  if (!unchanged) setScene(data)
  const session = useMemo(() => createAssemblySession(scene), [scene])
  useLayoutEffect(() => () => session.dispose(), [session])
  return (
    <section className={styles.explorer} aria-label="Assembly Explorer">
      <div className={styles.switcher}>
        <div className={styles.view} role="group" aria-label="Assembly view">
          {(['tree', 'exploded'] as const).map((id) => (
            <ActionButton
              key={id}
              Element="button"
              type="button"
              variant="ghost"
              size="sm"
              tabIndex={0}
              aria-pressed={mode === id}
              onClick={() => {
                state.value = { ...state.peek(), mode: id }
              }}
            >
              {id === 'tree' ? 'Tree' : 'Exploded'}
            </ActionButton>
          ))}
        </div>
      </div>
      {mode === 'tree' ? (
        <TreeView data={data} state={state} scroll={scroll} />
      ) : (
        <ExplodedView data={data} session={session} />
      )}
    </section>
  )
}

function Connectors({
  offset,
  count,
  step,
  gap,
}: {
  offset: number
  count: number
  step: number
  gap: number
}) {
  const end = (count - 1) / 2
  const start = Math.min(-end, offset)
  const x = (column: number) => 1 + (column - start) * step
  const right = x(Math.max(end, offset))
  const middle = gap / 2
  const stems = Array.from(
    { length: count },
    (_, i) => `M${x(i - end)} ${middle}V${gap}`
  )
  return (
    <svg
      aria-hidden="true"
      className="absolute bottom-full pointer-events-none stroke-current text-3/30"
      style={{ left: `calc(50% + ${start * step - 1}px)` }}
      width={right + 1}
      height={gap}
      fill="none"
      shapeRendering="crispEdges"
      strokeLinecap="square"
    >
      <path
        d={`M${x(offset)} 0V${middle} M1 ${middle}H${right} ${stems.join(' ')}`}
      />
    </svg>
  )
}

function TreeView({
  data,
  state,
  scroll,
}: Navigation & { data: VerticalResult }) {
  useSignals()
  const { zoom: manualZoom, autoFit, all, branch } = state.value
  const importsId = useId()
  const menuTarget = useContext(AreaMenuTarget)
  const [inspect, setInspect] = useState<{ path: string; level: number }>()
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const rows = verticalRows(data, state.value)
  const maxColumns = Math.max(...rows.map((row) => row.cards.length))
  const [{ width: viewportWidth, height: viewportHeight }, setViewportSize] =
    useState({ width: 0, height: 0 })
  const zoom =
    autoFit && viewportWidth && viewportHeight
      ? clamp(
          fitVertical(rows.length, maxColumns, viewportWidth, viewportHeight)
        )
      : manualZoom
  const { width, step, gap, label, rowHeight, padding } = verticalLayout(
    zoom,
    maxColumns,
    viewportWidth
  )
  const treeStyle = {
    padding,
    '--picture-size': `${width}px`,
    '--label-height': `${label}px`,
    '--step': `${step}px`,
  }
  const measured = viewportWidth > 0
  const restoring = useRef(true)
  useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    const resize = () =>
      setViewportSize({ width: node.clientWidth, height: node.clientHeight })
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    resize()
    return () => observer.disconnect()
  }, [])
  const hasHelpers = Array.from(data.index.values()).some(
    (entry) => entry.sourceOnly
  )
  const trail = rows.flatMap(({ cards, active }) =>
    active === -1 ? [] : [cards[active]]
  )
  const focus = useRef<
    { x: number; y: number; left: number; top: number } | undefined
  >(undefined)
  const zoomTo = useCallback(
    (next: number, x?: number, y?: number) => {
      const node = viewport.current
      if (!node) return
      const px = x ?? node.clientWidth / 2
      const py = y ?? node.clientHeight / 2
      if (clamp(next) === zoom) return
      focus.current = {
        x: px,
        y: py,
        left: (node.scrollLeft + px - node.scrollWidth / 2) / step,
        top: (node.scrollTop + py - padding) / rowHeight,
      }
      state.value = { ...state.peek(), zoom: clamp(next), autoFit: false }
    },
    [state, step, rowHeight, padding, zoom]
  )
  useEffect(() => {
    const node = viewport.current
    if (!node) return
    function wheel(event: WheelEvent) {
      if (
        !node ||
        !(event.ctrlKey || event.metaKey) ||
        (event.target instanceof Element && event.target.closest('dialog'))
      )
        return
      event.preventDefault()
      const rect = node.getBoundingClientRect()
      zoomTo(
        (state.peek().autoFit ? zoom : state.peek().zoom) *
          Math.exp(-event.deltaY * 0.008),
        event.clientX - rect.left,
        event.clientY - rect.top
      )
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [state, zoom, zoomTo])
  useLayoutEffect(() => {
    const node = viewport.current
    if (!node || !measured) return
    if (restoring.current) {
      restoring.current = false
      if (scroll.current) {
        node.scrollTo(scroll.current)
        return
      }
    }
    if (focus.current) return
    node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2
    node.scrollTop = node.scrollHeight
  }, [branch, all, maxColumns, autoFit, measured, scroll])
  useLayoutEffect(() => {
    const node = viewport.current
    const point = focus.current
    if (!node || !point) return
    node.scrollLeft = node.scrollWidth / 2 + point.left * step - point.x
    node.scrollTop = padding + point.top * rowHeight - point.y
    focus.current = undefined
  }, [step, padding, rowHeight])
  function choose(card: Card, level: number, expanded: boolean) {
    if (!card.imports.length) return setInspect({ path: card.path, level })
    const next = trail.slice(0, level).map((c) => c.path)
    if (!expanded) next.push(card.path)
    state.value = { ...state.peek(), branch: next }
  }
  function fit() {
    state.value = { ...state.peek(), autoFit: true }
  }
  return (
    <>
      {menuTarget && (
        <AreaMenu>
          <HeaderMenu buttonLabel="Assembly Explorer menu">
            <Menu.Item>
              <button type="button" className="menuButton" onClick={fit}>
                Fit assembly
              </button>
            </Menu.Item>
            <Menu.Item>
              <button
                type="button"
                className="menuButton"
                onClick={() => zoomTo(1)}
              >
                Reset zoom
              </button>
            </Menu.Item>
            <Menu.Item>
              <button
                type="button"
                className="menuButton"
                disabled={zoom >= 1.8}
                onClick={() => zoomTo(zoom * 1.2)}
              >
                Zoom in
              </button>
            </Menu.Item>
            <Menu.Item>
              <button
                type="button"
                className="menuButton"
                disabled={zoom <= minimumZoom}
                onClick={() => zoomTo(zoom / 1.2)}
              >
                Zoom out
              </button>
            </Menu.Item>
            {trail.map(
              (card, level) =>
                !card.error &&
                !card.sourceOnly && (
                  <Menu.Item key={card.path}>
                    <button
                      type="button"
                      className="menuButton"
                      onClick={() => setInspect({ path: card.path, level })}
                    >
                      Preview {card.title}
                    </button>
                  </Menu.Item>
                )
            )}
            {hasHelpers && (
              <Menu.Item>
                <button
                  type="button"
                  className="menuButton"
                  onClick={() => {
                    state.value = { ...state.peek(), all: !all }
                  }}
                >
                  {all ? 'Hide source-only files' : 'Show all imports'}
                </button>
              </Menu.Item>
            )}
          </HeaderMenu>
        </AreaMenu>
      )}
      <div className={styles.toolbar}>
        <AssemblyPath
          data={data}
          items={rows.flatMap(({ cards, active }, level) => {
            const card = cards[active] ?? (level === 0 ? cards[0] : undefined)
            if (!card) return []
            const canNavigate =
              level < trail.length - 1 ||
              (active < 0 && card.imports.length > 0)
            return [
              {
                path: card.path,
                onClick: canNavigate
                  ? () => choose(card, level, false)
                  : undefined,
              },
            ]
          })}
        />
        {hasHelpers && !menuTarget && (
          <Toggle
            name={importsId}
            offLabel=""
            onLabel="All imports"
            checked={all}
            onChange={() => {
              state.value = { ...state.peek(), all: !all }
            }}
          />
        )}
        <div className={styles.controls}>
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            tabIndex={0}
            type="button"
            iconOnly
            aria-label="Zoom out"
            disabled={zoom <= minimumZoom}
            onClick={() => zoomTo(zoom / 1.2)}
          >
            −
          </ActionButton>
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            tabIndex={0}
            type="button"
            aria-label="Reset zoom"
            onClick={() => zoomTo(1)}
          >
            {Math.round(zoom * 100)}%
          </ActionButton>
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            tabIndex={0}
            type="button"
            iconOnly
            aria-label="Zoom in"
            disabled={zoom >= 1.8}
            onClick={() => zoomTo(zoom * 1.2)}
          >
            +
          </ActionButton>
          <ActionButton
            Element="button"
            variant="ghost"
            size="sm"
            tabIndex={0}
            type="button"
            onClick={fit}
          >
            Fit
          </ActionButton>
        </div>
      </div>
      <div
        ref={viewport}
        className={styles.viewport}
        onScroll={({ currentTarget }) => {
          scroll.current = {
            left: currentTarget.scrollLeft,
            top: currentTarget.scrollTop,
          }
        }}
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            event.pointerType !== 'mouse' ||
            (event.target instanceof Element &&
              event.target.closest('button, dialog'))
          )
            return
          const node = event.currentTarget
          node.setPointerCapture(event.pointerId)
          drag.current = {
            x: node.scrollLeft + event.clientX,
            y: node.scrollTop + event.clientY,
          }
        }}
        onPointerMove={(event) => {
          if (!drag.current) return
          event.currentTarget.scrollTo(
            drag.current.x - event.clientX,
            drag.current.y - event.clientY
          )
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <div
          className={styles.tree}
          data-project-view="tiles"
          style={treeStyle}
        >
          {rows.map(({ cards, active }, i) => {
            const parent = rows[i - 1]
            const offset = parent
              ? parent.active - (parent.cards.length - 1) / 2
              : 0
            return (
              <div
                key={i}
                className={styles.row}
                style={{ marginTop: i ? gap : 0 }}
              >
                {parent && (
                  <Connectors
                    count={cards.length}
                    offset={offset}
                    step={step}
                    gap={gap}
                  />
                )}
                <ul>
                  {cards.map((card, j) => (
                    <PartCard
                      key={card.path}
                      viewport={viewport}
                      card={card}
                      data={data}
                      expanded={active === j}
                      choose={() => choose(card, i, active === j)}
                      inspect={
                        inspect?.path === card.path && inspect.level === i
                      }
                      show={() => setInspect({ path: card.path, level: i })}
                      close={() => setInspect(undefined)}
                    />
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
