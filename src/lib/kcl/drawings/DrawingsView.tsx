import { useCallback, useEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { DrawingDocument } from '@src/lib/kcl/drawings/placement'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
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
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import {
  useProjection,
  type SheetDraft,
} from '@src/lib/kcl/drawings/mesh/Projection'
import {
  useDrawingModel,
  readImport,
  type ExportGlb,
} from '@src/lib/kcl/drawings/mesh/useDrawingModel'
import { isErr, reportRejection } from '@src/lib/trap'
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch'
import styles from './DrawingsView.module.css'

export interface DrawingDraft {
  sheets: Map<string, SheetDraft>
  imported?: Model
  selected?: string
}

/** One tab per top-level Sheet declaration in the bound file's evaluated output. */
export function DrawingsView({
  execution,
  session,
  exportGlb,
  draft,
  drawingDocument,
  editor,
}: {
  drawingDocument?: ReadonlySignal<DrawingDocument | undefined>
  editor?: Editor
  exportGlb?: ExportGlb
  draft?: DrawingDraft
  execution: ReadonlySignal<KclViewExecutionState>
  session: Pick<KclSession, 'state' | 'reconnect'>
}) {
  useSignals()
  const [book] = useState<DrawingDraft>(() => draft ?? { sheets: new Map() })
  const [selectedName, setSelectedName] = useState(book.selected)
  const [imported, setImported] = useState(book.imported)
  const [showTools, setShowTools] = useState<boolean>()
  const [failure, setFailure] = useState('')
  const [importing, setImporting] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const open = async (files: File[]) => {
    if (!files.length || importing) return
    setImporting(true)
    const next = await readImport(files)
    setImporting(false)
    if (isErr(next)) {
      setFailure(next.message)
      return
    }
    setFailure('')
    book.imported = next
    setImported(next)
  }
  const document = drawingDocument?.value
  const output = execution.value
  const sheets = output.result ? getDrawingSheets(output.result.variables) : []
  const live = useDrawingModel(
    output,
    sheets.length && !imported ? exportGlb : undefined
  )
  const model = imported ?? live.model
  const loading = importing || (!imported && live.loading)
  const error = output.error
  const selectedId = sheets.some((sheet) => sheet.name === selectedName)
    ? (selectedName ?? null)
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
      <p role="alert" className="p-4">
        {error.message}
      </p>
    )
  if (output.running && !output.result)
    return (
      <p role="status" className="p-4">
        Loading drawings...
      </p>
    )
  return (
    <div
      className={styles.area}
      data-tools={
        showTools === undefined ? 'auto' : showTools ? 'open' : 'closed'
      }
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        open(Array.from(e.dataTransfer.files)).catch(reportRejection)
      }}
    >
      {(failure || live.error) && (
        <div
          role="alert"
          className="flex items-center justify-between px-3 py-1 text-xs"
        >
          {failure || live.error}
          {failure && (
            <button type="button" onClick={() => setFailure('')}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {output.stale && !output.running && (
        <p role="status" className="px-3 py-1 text-xs text-2">
          Drawings are out of date. Use Render code to update them.
        </p>
      )}
      <AreaMenu>
        {sheets.length > 0 && (
          <div className={styles.source}>
            <span
              title={model && model.triangles.toLocaleString() + ' triangles'}
            >
              {loading
                ? 'Loading mesh…'
                : (imported?.name ?? (model ? 'KCL model' : ''))}
            </span>
            {imported && (
              <button
                type="button"
                onClick={() => {
                  book.imported = undefined
                  setImported(undefined)
                  setFailure('')
                }}
              >
                Use KCL model
              </button>
            )}
            <button
              type="button"
              disabled={importing}
              onClick={() => input.current?.click()}
              title="Choose one GLB or glTF and its supporting files"
            >
              Import glTF
            </button>
            <input
              ref={input}
              hidden
              type="file"
              multiple
              accept=".glb,.gltf,.bin,.png,.jpeg,.jpg,.webp,.ktx2"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? [])
                e.target.value = ''
                open(files).catch(reportRejection)
              }}
            />
          </div>
        )}
      </AreaMenu>
      <Tabs
        label="Drawing sheets"
        selectedId={selectedId}
        onChange={(id) => {
          book.selected = id
          setSelectedName(id)
        }}
        postfixAlign="end"
        postfix={
          model && (
            <div className={styles.toggles}>
              <button type="button" onClick={() => setShowTools(false)}>
                Hide settings
              </button>
              <button type="button" onClick={() => setShowTools(true)}>
                View settings
              </button>
            </div>
          )
        }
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
        items={sheets.map((sheet, index) => ({
          id: sheet.name,
          label: sheet.name,
          title: `${sheet.size}: ${sheet.width.value} ${sheet.width.unit} x ${sheet.height.value} ${sheet.height.unit}`,
          renderPanel: (active) => (
            <SheetCanvas
              key={sheet.name}
              editor={editor}
              document={document}
              sheet={sheet}
              model={active ? model : undefined}
              loading={loading}
              detail={index > 0}
              page={index + 1 + ' / ' + sheets.length}
              drafts={book.sheets}
            />
          ),
        }))}
      />
    </div>
  )
}

/** Physical paper dimensions become CSS pixels before the viewport's pan and zoom transform. */
function SheetCanvas({
  sheet,
  model,
  loading,
  page,
  detail,
  drafts,
  editor,
  document,
}: {
  editor?: Editor
  document?: DrawingDocument
  sheet: DrawingSheet
  model?: Model
  loading: boolean
  page: string
  detail: boolean
  drafts: Map<string, SheetDraft>
}) {
  const width = sheet.width.value * pixelsPerUnit(sheet.width.unit)
  const height = sheet.height.value * pixelsPerUnit(sheet.height.unit)
  const { art, tools } = useProjection({
    editor,
    document,
    model,
    loading,
    name: sheet.name,
    drafts,
    detail,
    paper: {
      name: sheet.size,
      width: width / pixelsPerUnit('mm'),
      height: height / pixelsPerUnit('mm'),
      page,
    },
  })
  const viewport = useRef<HTMLDivElement>(null)
  const transform = useRef<ReactZoomPanPinchRef>(null)
  const autoFit = useRef(true)
  const stopFitting = () => {
    autoFit.current = false
  }
  const [fitScale, setFitScale] = useState(1)
  const measureFitScale = useCallback(() => {
    const el = viewport.current
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return
    return Math.min(
      1,
      Math.max(el.clientWidth - 64, el.clientWidth / 2) / width,
      Math.max(el.clientHeight - 92, el.clientHeight / 2) / height
    )
  }, [width, height])
  const fitSheet = useCallback(
    (duration = 200) => {
      const scale = measureFitScale()
      if (scale === undefined) return
      autoFit.current = true
      transform.current?.centerView(scale, duration).catch(reportRejection)
    },
    [measureFitScale]
  )

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      const scale = measureFitScale()
      if (scale === undefined) return
      setFitScale(scale)
      if (autoFit.current) fitSheet(0)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitSheet, measureFitScale])

  return (
    <div className="relative flex h-full w-full min-w-0">
      <div
        ref={viewport}
        className={styles.viewport}
        aria-label="Drawing canvas"
      >
        <TransformWrapper
          ref={transform}
          minScale={Math.min(0.1, fitScale / 2)}
          maxScale={4}
          limitToBounds={false}
          centerZoomedOut={false}
          onPanningStart={stopFitting}
          onZoomStart={stopFitting}
          onPinchStart={stopFitting}
          panning={{ excluded: ['projection-hit'] }}
        >
          <TransformComponent wrapperClass={styles.canvas}>
            <div
              role="img"
              aria-label={`${sheet.name} - ${sheet.size} drawing sheet`}
              className={styles.paper}
              style={{ width, height }}
            >
              {art}
            </div>
          </TransformComponent>
          <DrawingRulers sheet={sheet} />
          <div
            className={styles.controls}
            role="group"
            aria-label="Drawing navigation"
          >
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => {
                stopFitting()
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
                stopFitting()
                transform.current?.zoomIn().catch(reportRejection)
              }}
            >
              +
            </button>
          </div>
          {!model && (
            <p className={styles.hint}>
              {loading ? 'Loading model…' : 'Drag to pan, scroll to zoom'}
            </p>
          )}
        </TransformWrapper>
      </div>
      {tools && <div className={styles.tools}>{tools}</div>}
    </div>
  )
}
