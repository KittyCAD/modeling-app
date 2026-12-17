import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  sheetLayout,
  writeLayout,
  type DrawingDocument,
} from '@src/lib/kcl/drawings/placement'
import { isErr } from '@src/lib/trap'
import { Sheet } from '@src/lib/kcl/drawings/mesh/Sheet'
import { directions } from '@src/lib/kcl/drawings/mesh/project'
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import {
  arrange,
  label,
  layout,
  newView,
  ratio,
  startViews,
  useProjections,
  type Paper,
  type Placed,
  type View,
} from '@src/lib/kcl/drawings/mesh/views'
import styles from './Projection.module.css'

const commonScales = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20, 50, 100,
]

export interface SheetDraft {
  views: View[]
  selected: number
  title?: string
}

function saveSvg(el: SVGSVGElement, name: string) {
  const clean = el.cloneNode(true)
  if (!(clean instanceof SVGSVGElement)) return
  for (const hit of clean.querySelectorAll('[data-ui]')) hit.remove()
  const xml = new XMLSerializer().serializeToString(clean)
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
  const link = document.createElement('a')
  link.download = name + '.svg'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function useProjection({
  model,
  paper,
  name,
  drafts,
  loading,
  detail,
  editor,
  document,
}: {
  editor?: Editor
  document?: DrawingDocument
  model?: Model
  paper: Paper
  name: string
  drafts: Map<string, SheetDraft>
  loading: boolean
  detail: boolean
}) {
  const [loadedDoc, setLoadedDoc] = useState<DrawingDocument>()
  const [binding, setBinding] = useState<ReturnType<typeof sheetLayout>>()
  const [failure, setFailure] = useState('')
  const [draft, setDraft] = useState<SheetDraft>(
    () =>
      drafts.get(name) ?? {
        views: layout(detail ? [newView(0, 'Isometric')] : startViews(), paper)
          .views,
        selected: detail ? 0 : 3,
      }
  )
  const [preview, setPreview] = useState<View>()
  if (
    document &&
    document !== loadedDoc &&
    !preview &&
    (!loadedDoc || !editor || document.source === editor.contents.peek())
  ) {
    setLoadedDoc(document)
    const next = sheetLayout(document, name, paper)
    setBinding(next)
    setFailure('')
    if (!isErr(next)) {
      const loaded = next.found
        ? next.entries.map((entry) => entry.view)
        : layout(detail ? [newView(0, 'Isometric')] : startViews(), paper).views
      const views = loaded.map((v) => {
        const previous = draft.views[v.id]
        if (!previous || previous.direction !== v.direction) return v
        return {
          ...v,
          hidden: previous.hidden,
          shade: previous.shade,
          hatch: previous.hatch,
          note: previous.note,
        }
      })
      setDraft({
        ...draft,
        views,
        selected: Math.max(
          0,
          Math.min(
            draft.views.findIndex((v) => v.id === draft.selected),
            views.length - 1
          )
        ),
      })
    }
  }
  const { selected } = draft
  const views = preview
    ? draft.views.map((v) => (v.id === preview.id ? preview : v))
    : draft.views
  const [highlight, setHighlight] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{
    id: number
    x: number
    y: number
    view: Placed
    source: DrawingDocument | undefined
    to?: View
  } | null>(null)
  const { cache, busy, error } = useProjections(model, views)
  const placed = arrange(views, paper, cache)
  const view = views.find((v) => v.id === selected) ?? views[0]
  const active = placed.find((v) => v.id === selected) ?? placed[0]
  const title = draft.title ?? model?.name.replace(/\.(glb|gltf)$/i, '') ?? ''
  useEffect(() => {
    drafts.set(name, draft)
  }, [drafts, name, draft])
  function commit(next: View[], id = selected) {
    if (editor) {
      if (!binding || isErr(binding)) return
      const error = writeLayout(editor, binding, next)
      if (isErr(error)) {
        setFailure(error.message)
        return
      }
    }
    setFailure('')
    setDraft({ ...draft, views: next, selected: id })
  }
  function patch(changes: Partial<View>) {
    const next = draft.views.map((v) =>
      v.id === selected ? { ...v, ...changes } : v
    )
    if ('direction' in changes || 'scale' in changes || 'cut' in changes)
      commit(next)
    else setDraft({ ...draft, views: next })
  }
  function select(id: number) {
    setDraft((old) => ({ ...old, selected: id }))
    setHighlight(true)
  }
  function arrangeViews(next: View[], id: number) {
    commit(layout(next, paper).views, id)
  }
  function add() {
    const id = Math.max(
      ...views.map((v) => v.id + 1),
      binding && !isErr(binding) ? binding.entries.length : 0
    )
    const direction =
      directions.find(
        (dir) => !views.some((v) => v.direction === dir && v.cut === null)
      ) ?? 'Front'
    const added = newView(id, direction)
    const candidates = layout([...views, added], paper).views
    const distance = (point: View) =>
      Math.min(
        ...views.map((v) =>
          Math.hypot(
            (v.x - point.x) * paper.width,
            (v.y - point.y) * paper.height
          )
        )
      )
    const { x, y } = candidates.reduce((a, b) =>
      distance(a) > distance(b) ? a : b
    )
    commit([...views, { ...added, x, y }], id)
    setHighlight(true)
  }
  function remove() {
    const next = views.filter((v) => v.id !== selected)
    if (next.length) commit(next, next[0].id)
  }
  function pick(e: PointerEvent<SVGGElement>, v: Placed) {
    if (e.button !== 0 || drag.current) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    select(v.id)
    setPreview(views.find((view) => view.id === v.id))
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      view: v,
      source: loadedDoc,
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const from = drag.current
    const bounds = svg.current?.getBoundingClientRect()
    if (!from || from.id !== e.pointerId || !bounds?.width || !bounds.height)
      return
    if (!from.to && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 2)
      return
    const v = from.view
    const padX = Math.min(0.5, (v.w / 2 + 11) / paper.width)
    const padY = Math.min(0.5, (v.h / 2 + 11) / paper.height)
    if (from.source !== loadedDoc || view.id !== v.id) return
    const to = {
      ...view,
      x: Math.max(
        padX,
        Math.min(1 - padX, v.x + (e.clientX - from.x) / bounds.width)
      ),
      y: Math.max(
        padY,
        Math.min(
          1 - padY - 39 / paper.height,
          v.y + (e.clientY - from.y) / bounds.height
        )
      ),
    }
    from.to = to
    setPreview(to)
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const from = drag.current
    if (!from || e.pointerId !== from.id) return
    drag.current = null
    setPreview(undefined)
    const to = from.to
    if (!to || from.source !== loadedDoc) return
    commit(
      draft.views.map((v) => (v.id === to.id ? to : v)),
      to.id
    )
  }
  function cancel(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== e.pointerId) return
    drag.current = null
    setPreview(undefined)
  }
  const outside = placed.some(
    (v) =>
      v.d &&
      (v.cx - v.w / 2 < 10 ||
        v.cy - v.h / 2 < 10 ||
        v.cx + v.w / 2 > paper.width - 10 ||
        v.cy + v.h / 2 > paper.height - 48)
  )
  const art = model && (
    <div
      className={styles.art}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onPointerDown={() => setHighlight(false)}
    >
      {(failure || isErr(binding)) && (
        <div className={styles.warning} role="alert">
          {isErr(binding) ? binding.message : failure}
        </div>
      )}
      <Sheet
        svg={svg}
        title={title}
        paper={paper}
        views={placed}
        selected={selected}
        showSelection={highlight}
        onPick={pick}
      />
    </div>
  )
  const tools = model && (
    <aside aria-label="Projection settings" className={styles.panel}>
      <div className={styles.group}>
        <div className={styles.row}>
          <strong>Views</strong>
          <button type="button" disabled={views.length >= 12} onClick={add}>
            + Add view
          </button>
        </div>
        <div className={styles.list}>
          {views.map((v) => (
            <button
              type="button"
              aria-pressed={selected === v.id}
              key={v.id}
              onClick={() => select(v.id)}
            >
              {label(v, views)}
              <span>
                {v.cut !== null ? v.direction : v.shade ? 'Shaded' : ''}
              </span>
            </button>
          ))}
        </div>
        <div className={styles.row}>
          <button type="button" onClick={() => arrangeViews(views, selected)}>
            Arrange
          </button>
          <button type="button" disabled={views.length === 1} onClick={remove}>
            Remove
          </button>
        </div>
      </div>
      <div className={styles.group}>
        <div className={styles.row}>
          <strong>{label(view, views)}</strong>
          <span
            className="text-2 tabular-nums"
            title="View center from the top left of the sheet"
          >
            {Number(active.cx.toFixed(2))}, {Number(active.cy.toFixed(2))} mm
          </span>
        </div>
        <label className={styles.row}>
          Direction
          <select
            value={view.direction}
            onChange={(e) => {
              const direction = directions.find((dir) => dir === e.target.value)
              if (direction) patch({ direction })
            }}
          >
            {directions.map((dir) => (
              <option key={dir}>{dir}</option>
            ))}
          </select>
        </label>
        <label className={styles.row}>
          Scale
          <select
            value={view.scale ?? ''}
            onChange={(e) => patch({ scale: Number(e.target.value) || null })}
          >
            <option value="">Auto {active.d ? ratio(active.auto) : ''}</option>
            {view.scale && !commonScales.includes(view.scale) && (
              <option value={view.scale}>{ratio(view.scale)}</option>
            )}
            {commonScales.map((n) => (
              <option value={n} key={n}>
                {ratio(n)}
              </option>
            ))}
          </select>
        </label>
        {(
          [
            ['hidden', 'Hidden lines'],
            ['shade', 'Shaded'],
          ] as const
        ).map(([field, caption]) => (
          <label key={field}>
            <input
              type="checkbox"
              checked={view[field]}
              onChange={(e) => patch({ [field]: e.target.checked })}
            />
            {caption}
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={view.cut !== null}
            onChange={(e) => patch({ cut: e.target.checked ? 50 : null })}
          />
          Section cut
        </label>
        {view.cut !== null && (
          <>
            <label className={styles.row}>
              Depth
              <input
                type="range"
                min="1"
                max="99"
                value={view.cut}
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onChange={(e) => {
                  const cut = Number(e.target.value)
                  if (e.target.matches(':active')) setPreview({ ...view, cut })
                  else patch({ cut })
                }}
                onPointerUp={(e) => {
                  setPreview(undefined)
                  patch({ cut: Number(e.currentTarget.value) })
                }}
                onPointerCancel={() => setPreview(undefined)}
              />
              <span>{view.cut}%</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={view.hatch}
                onChange={(e) => patch({ hatch: e.target.checked })}
              />
              Hatching
            </label>
          </>
        )}
        <input
          type="text"
          aria-label="View note"
          maxLength={38}
          value={view.note}
          placeholder="Add a note"
          onChange={(e) => patch({ note: e.target.value })}
        />
      </div>
      <div className={styles.group}>
        <strong>Sheet title</strong>
        <input
          type="text"
          aria-label="Sheet title"
          value={title}
          maxLength={64}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
        {error && <span role="alert">{error}</span>}
        {outside && (
          <span role="alert">
            View outside drawing area. Use Arrange to fit.
          </span>
        )}
        <button
          className={styles.save}
          type="button"
          disabled={busy || loading || !!error}
          onClick={() =>
            svg.current && saveSvg(svg.current, title + ' - ' + name)
          }
        >
          {busy && !error ? 'Projecting…' : 'Export SVG'}
        </button>
      </div>
    </aside>
  )
  return { art, tools }
}
