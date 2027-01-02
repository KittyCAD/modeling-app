import { useCallback, useEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import { Tabs } from '@kittycad/ui-components'
import { DrawingRulers } from '@src/lib/kcl/drawings/DrawingRulers'
import { pixelsPerUnit } from '@src/lib/kcl/drawings/rulers'
import {
  getDrawingSheets,
  type DrawingSheet,
} from '@src/lib/kcl/drawings/sheets'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import { reportRejection } from '@src/lib/trap'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch'
import styles from './DrawingsView.module.css'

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
  if (connection === 'error' || (connection === 'connecting' && !error))
    return (
      <div className="relative h-full w-full">
        <KclConnectionStatus session={session} />
      </div>
    )
  if (error)
    return (
      <div className="w-full overflow-auto p-2.5">
        <p role="alert" className={areaNotice.blockingError}>
          {error.message}
        </p>
      </div>
    )
  if (output.running && !output.result)
    return (
      <p role="status" className="p-4">
        Loading drawings...
      </p>
    )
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
            No drawing sheets in this file. In @settings, set{' '}
            <code>{'kclVersion = "4.0-preview"'}</code>. Then add this line.
            <code className="mt-2 block break-words">
              sheet = drawing::standardSheet(size = drawing::SheetSize::IsoA4,
              orientation = drawing::SheetOrientation::Portrait)
            </code>
          </p>
        }
        items={sheets.map((sheet) => ({
          id: sheet.name,
          label: sheet.name,
          title: `${sheet.size}: ${sheet.width.value} ${sheet.width.unit} x ${sheet.height.value} ${sheet.height.unit}`,
          renderPanel: () => <SheetCanvas sheet={sheet} />,
        }))}
      />
    </div>
  )
}

/** Physical paper dimensions become CSS pixels before the viewport's pan and zoom transform. */
function SheetCanvas({ sheet }: { sheet: DrawingSheet }) {
  const width = sheet.width.value * pixelsPerUnit(sheet.width.unit)
  const height = sheet.height.value * pixelsPerUnit(sheet.height.unit)
  const viewport = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const hint = useRef<HTMLParagraphElement>(null)
  const transform = useRef<ReactZoomPanPinchRef>(null)
  const [fitScale, setFitScale] = useState(1)
  const measureFitScale = useCallback(() => {
    const el = viewport.current
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return
    if (!controls.current || !hint.current) return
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
      if (scale === undefined) return
      transform.current?.centerView(scale, duration).catch(reportRejection)
    },
    [measureFitScale]
  )

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    let fitted = false
    const observer = new ResizeObserver(() => {
      const scale = measureFitScale()
      if (scale === undefined) return
      setFitScale(scale)
      if (fitted) return
      fitted = true
      fitSheet(0)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitSheet, measureFitScale])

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
            role="img"
            aria-label={`${sheet.name} - ${sheet.size} drawing sheet`}
            className={styles.paper}
            style={{ width, height }}
          />
        </TransformComponent>
        <DrawingRulers sheet={sheet} />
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
          <button type="button" onClick={() => fitSheet()}>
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
        </div>
        <p ref={hint} className={styles.hint}>
          Drag to pan, scroll to zoom
        </p>
      </TransformWrapper>
    </div>
  )
}
