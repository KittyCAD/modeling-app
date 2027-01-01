import { Tabs } from '@kittycad/ui-components'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { DrawingRulers } from '@src/lib/kcl/drawings/DrawingRulers'
import { pixelsPerUnit } from '@src/lib/kcl/drawings/rulers'
import {
  type DrawingSheet,
  getDrawingSheets,
} from '@src/lib/kcl/drawings/sheets'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import { reportRejection } from '@src/lib/trap'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type ReactZoomPanPinchRef,
  TransformComponent,
  TransformWrapper,
} from 'react-zoom-pan-pinch'
import styles from './DrawingsView.module.css'
import {
  type Layout,
  readLayout,
  unitsPerMm,
} from '@src/lib/kcl/drawings/layout'
import { ProjectionSheet } from '@src/lib/kcl/drawings/ProjectionSheet'

/** One tab per top-level Sheet declaration in the bound file's evaluated output. */
export function DrawingsView({
  execution,
  session,
}: {
  execution: ReadonlySignal<KclViewExecutionState>
  session: Pick<KclSession, 'state' | 'reconnect'>
}) {
  useSignals()
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const output = execution.value
  const sheets = output.result ? getDrawingSheets(output.result.variables) : []
  const error = output.error
  const selectedId = sheets.some((sheet) => sheet.name === selectedName)
    ? selectedName
    : (sheets[0]?.name ?? null)
  const connection = session.state.value.type
  if (connection === 'error' || (connection === 'connecting' && !error)) {
    return (
      <div className="relative h-full w-full">
        <KclConnectionStatus session={session} />
      </div>
    )
  }
  if (error) {
    return (
      <div className="w-full overflow-auto p-2.5">
        <p role="alert" className={areaNotice.blockingError}>
          {error.message}
        </p>
      </div>
    )
  }
  if (output.running && !output.result) {
    return (
      <p role="status" className="p-4">
        Loading drawings...
      </p>
    )
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {output.stale && !output.running && (
        <p role="status" className="px-3 py-1 text-xs text-2">
          Drawings are out of date. Use Render code to update them.
        </p>
      )}
      <Tabs
        label="Drawing sheets"
        selectedId={selectedId}
        onChange={setSelectedName}
        emptyState={
          <p className="p-4 text-sm">
            No drawing sheets in this file. Create one with{' '}
            <code>
              drawing::standardSheet(size = drawing::SheetSize::IsoA4,
              orientation = drawing::SheetOrientation::Portrait)
            </code>
            .
          </p>
        }
        items={sheets.map((sheet) => ({
          id: sheet.name,
          label: sheet.name,
          title: `${sheet.size}: ${sheet.width.value} ${sheet.width.unit} x ${sheet.height.value} ${sheet.height.unit}`,
          renderPanel: () => (
            <SheetCanvas
              sheet={sheet}
              layout={readLayout(
                output.result?.variables[`${sheet.name}Layout`]
              )}
            />
          ),
        }))}
      />
    </div>
  )
}

/** Physical paper dimensions become CSS pixels before the viewport's pan and zoom transform. */
export function SheetCanvas({
  sheet,
  layout,
}: {
  sheet: DrawingSheet
  layout?: Layout
}) {
  const [selected, select] = useState<string>()
  const paper = useRef<HTMLDivElement>(null)
  const supported =
    sheet.size === 'ANSI B' && sheet.width.value > sheet.height.value
  const title = layout?.title
  function focus(name: string, x: number, y: number) {
    select(name)
    const el = viewport.current
    if (!el) {
      return
    }
    const scale = Math.min(
      4,
      el.clientWidth / (name === 'title' ? 600 : 850),
      el.clientHeight / 310
    )
    transform.current
      ?.setTransform(
        el.clientWidth / 2 - (x * width * scale) / 431.8,
        el.clientHeight / 2 - (y * height * scale) / 279.4,
        scale
      )
      .catch(reportRejection)
  }
  function download() {
    const svg = paper.current?.querySelector('svg')?.cloneNode(true)
    if (!(svg instanceof SVGSVGElement)) {
      return
    }
    svg.style.removeProperty('width')
    svg.style.removeProperty('height')
    for (const node of svg.querySelectorAll('[color]')) {
      node.setAttribute('color', '#101214')
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], {
        type: 'image/svg+xml',
      })
    )
    a.download = `${sheet.name}.svg`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const width = sheet.width.value * pixelsPerUnit(sheet.width.unit)
  const height = sheet.height.value * pixelsPerUnit(sheet.height.unit)
  const viewport = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const hint = useRef<HTMLParagraphElement>(null)
  const transform = useRef<ReactZoomPanPinchRef>(null)
  const [fitScale, setFitScale] = useState(1)
  const measureFitScale = useCallback(() => {
    const el = viewport.current
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) {
      return
    }
    if (!controls.current || !hint.current) {
      return
    }
    // centerView uses equal margins. Leave room for the larger overlay plus a small gap.
    const inset =
      Math.max(
        el.clientHeight - controls.current.offsetTop,
        hint.current.offsetTop + hint.current.offsetHeight
      ) + 4
    return Math.min(
      1,
      Math.max(el.clientWidth - 64, el.clientWidth / 2) / width,
      Math.max(el.clientHeight - 2 * inset, el.clientHeight / 2) / height
    )
  }, [width, height])
  const fitSheet = useCallback(
    (duration = 200) => {
      const scale = measureFitScale()
      if (scale === undefined) {
        return
      }
      transform.current?.centerView(scale, duration).catch(reportRejection)
    },
    [measureFitScale]
  )

  useEffect(() => {
    const el = viewport.current
    if (!el) {
      return
    }
    let lastFit: { scale: number; x: number; y: number } | undefined
    const observer = new ResizeObserver(() => {
      const scale = measureFitScale()
      if (scale === undefined) {
        return
      }
      setFitScale(scale)
      // Keep a fitted sheet framed when an editor or adjacent Area changes
      // size. Leave a manually panned or zoomed view alone.
      const current = transform.current?.state
      const wasFitted =
        !lastFit ||
        (current &&
          Math.abs(current.scale - lastFit.scale) < 0.0001 &&
          Math.abs(current.positionX - lastFit.x) < 1 &&
          Math.abs(current.positionY - lastFit.y) < 1)
      lastFit = {
        scale,
        x: (el.clientWidth - width * scale) / 2,
        y: (el.clientHeight - height * scale) / 2,
      }
      if (wasFitted) fitSheet(0)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitSheet, measureFitScale, width, height])

  return (
    <div ref={viewport} className={styles.viewport} aria-label="Drawing canvas">
      <TransformWrapper
        ref={transform}
        minScale={Math.min(0.1, fitScale / 2)}
        maxScale={4}
        limitToBounds={false}
        centerZoomedOut={false}
      >
        <TransformComponent wrapperClass={styles.canvas}>
          <div
            ref={paper}
            role="img"
            aria-label={`${sheet.name} - ${sheet.size} drawing sheet`}
            className={styles.paper}
            style={{ width, height }}
          >
            {layout && supported && (
              <ProjectionSheet layout={layout} selected={selected} />
            )}
          </div>
        </TransformComponent>
        <DrawingRulers sheet={sheet} />
        {layout && (
          <details className={styles.tree}>
            <summary>Sheet views ({layout.views.length})</summary>
            {!supported && (
              <p role="alert">Use ANSI B landscape for this layout.</p>
            )}
            {layout.warnings.map((w) => (
              <p key={w} role="alert">
                {w}
              </p>
            ))}
            {layout.views.map(({ name, letter, x, y, gap }) => (
              <div key={[name, letter, x, y].join(',')}>
                <button
                  type="button"
                  aria-pressed={selected === name}
                  onClick={() => focus(name, x + gap / 2, y)}
                >
                  {name}
                </button>
                <button
                  className="pl-4"
                  type="button"
                  aria-pressed={selected === `${name}/${letter}`}
                  onClick={() => focus(`${name}/${letter}`, x + gap, y)}
                >
                  ↳ Section {letter}-{letter}
                </button>
              </div>
            ))}
            {title && (
              <button
                type="button"
                onClick={() =>
                  focus(
                    'title',
                    (title.x + title.w / 2) / unitsPerMm,
                    (title.y + title.h / 2) / unitsPerMm
                  )
                }
              >
                Title block
              </button>
            )}
          </details>
        )}
        <div
          ref={controls}
          className={styles.controls}
          role="group"
          aria-label="Drawing navigation"
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => {
              transform.current?.zoomOut().catch(reportRejection)
            }}
          >
            -
          </button>
          <button
            type="button"
            onClick={() => {
              select(undefined)
              fitSheet()
            }}
          >
            Fit sheet
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => {
              transform.current?.zoomIn().catch(reportRejection)
            }}
          >
            +
          </button>
          {layout && supported && (
            <button
              type="button"
              disabled={layout.warnings.length > 0}
              onClick={download}
            >
              Save SVG
            </button>
          )}
        </div>
        <p ref={hint} className={styles.hint}>
          Drag to pan, scroll to zoom
        </p>
      </TransformWrapper>
    </div>
  )
}
