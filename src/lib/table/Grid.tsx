import toast from 'react-hot-toast'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  cellName,
  columnName,
  copyRange,
  rangeBetween,
  type Cell,
  type Sheet,
} from '@src/lib/table/sheet'
import styles from './TableView.module.css'

const rowHeight = 28
const columnWidth = 144
const gutter = 56
const origin = { row: 0, column: 0 }

function useCell({ rows, columnCount }: Sheet) {
  const [cell, setCell] = useState(origin)
  if (cell.row >= rows.length || cell.column >= columnCount) {
    setCell({
      row: Math.min(cell.row, rows.length - 1),
      column: Math.min(cell.column, columnCount - 1),
    })
  }
  return [cell, setCell] as const
}

export function Grid({ sheet }: { sheet: Sheet }) {
  const id = useId()
  const viewport = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const [anchor, setAnchor] = useCell(sheet)
  const [active, setActive] = useCell(sheet)
  const range = rangeBetween(anchor, active)
  const rows = useVirtualizer({
    count: sheet.rows.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => rowHeight,
    paddingStart: rowHeight,
    scrollPaddingStart: rowHeight,
  })
  const columns = useVirtualizer({
    count: sheet.columnCount,
    getScrollElement: () => viewport.current,
    estimateSize: () => columnWidth,
    horizontal: true,
    paddingStart: gutter,
    scrollPaddingStart: gutter,
  })

  function select(cell: Cell, extend: boolean) {
    if (!extend) setAnchor(cell)
    setActive(cell)
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const edge = event.ctrlKey || event.metaKey
    if (event.altKey) return
    const lastRow = sheet.rows.length - 1
    const lastColumn = sheet.columnCount - 1
    const page = Math.max(
      1,
      Math.floor(event.currentTarget.clientHeight / rowHeight) - 1
    )
    let { row, column } = active
    switch (event.key) {
      case 'ArrowUp':
        row = edge ? 0 : row - 1
        break
      case 'ArrowDown':
        row = edge ? lastRow : row + 1
        break
      case 'ArrowLeft':
        column = edge ? 0 : column - 1
        break
      case 'ArrowRight':
        column = edge ? lastColumn : column + 1
        break
      case 'PageUp':
        row -= page
        break
      case 'PageDown':
        row += page
        break
      case 'Home':
        column = 0
        if (edge) row = 0
        break
      case 'End':
        column = lastColumn
        if (edge) row = lastRow
        break
      default:
        return
    }
    event.preventDefault()
    row = Math.min(lastRow, Math.max(0, row))
    column = Math.min(lastColumn, Math.max(0, column))
    select({ row, column }, event.shiftKey)
    rows.scrollToIndex(row)
    columns.scrollToIndex(column)
  }

  const visibleColumns = columns.getVirtualItems()
  const visibleRows = rows.getVirtualItems()
  const inView =
    visibleRows.some(({ index }) => index === active.row) &&
    visibleColumns.some(({ index }) => index === active.column)
  const value = sheet.rows[active.row]?.[active.column] ?? ''
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col text-sm text-1">
      <div className="flex shrink-0 items-center border-b b-4 text-2">
        <span className="shrink-0 border-r b-4 px-3 py-1 font-mono text-xs">
          {cellName(anchor)}
          {(anchor.row !== active.row || anchor.column !== active.column) &&
            `:${cellName(active)}`}
        </span>
        <span className="truncate px-3" title={value}>
          {value}
        </span>
      </div>
      <div
        ref={viewport}
        role="grid"
        aria-label={sheet.name}
        aria-readonly="true"
        aria-multiselectable="true"
        aria-rowcount={sheet.rows.length + 1}
        aria-colcount={sheet.columnCount + 1}
        aria-activedescendant={inView ? `${id}-${cellName(active)}` : undefined}
        tabIndex={0}
        className={styles.grid}
        onKeyDown={navigate}
        onPointerLeave={() => {
          dragging.current = false
        }}
        onPointerUp={() => {
          dragging.current = false
        }}
        onCopy={(event) => {
          event.preventDefault()
          const { top, bottom, left, right } = range
          if ((bottom - top + 1) * (right - left + 1) > 1_000_000) {
            toast.error('Select at most one million cells to copy.')
            return
          }
          event.clipboardData.setData('text/plain', copyRange(sheet, range))
        }}
      >
        <div
          className="relative min-w-full"
          style={{ height: rows.getTotalSize(), width: columns.getTotalSize() }}
        >
          <div
            role="row"
            aria-rowindex={1}
            className="sticky top-0 z-20"
            style={{ height: rowHeight }}
          >
            <div
              role="columnheader"
              className={styles.heading}
              style={{ width: gutter }}
            />
            {visibleColumns.map(({ index, start, size }) => (
              <div
                role="columnheader"
                aria-colindex={index + 2}
                className={styles.heading}
                key={index}
                style={{ left: start, width: size }}
                data-selected={index >= range.left && index <= range.right}
              >
                {columnName(index)}
              </div>
            ))}
          </div>
          {visibleRows.map(({ index: row, start, size }) => (
            <div
              role="row"
              aria-rowindex={row + 2}
              key={row}
              className="absolute w-full"
              style={{ top: start, height: size }}
            >
              <div
                role="rowheader"
                aria-colindex={1}
                className={styles.heading}
                style={{ width: gutter }}
                data-selected={row >= range.top && row <= range.bottom}
              >
                {row + 1}
              </div>
              {visibleColumns.map(
                ({ index: column, start: left, size: width }) => {
                  const cell = { row, column }
                  const text = sheet.rows[row][column] ?? ''
                  return (
                    <div
                      key={column}
                      role="gridcell"
                      aria-colindex={column + 2}
                      aria-selected={
                        row >= range.top &&
                        row <= range.bottom &&
                        column >= range.left &&
                        column <= range.right
                      }
                      data-active={
                        row === active.row && column === active.column
                      }
                      id={`${id}-${cellName(cell)}`}
                      className={styles.cell}
                      style={{ left, width }}
                      title={text}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return
                        dragging.current = event.pointerType === 'mouse'
                        viewport.current?.focus({ preventScroll: true })
                        select(cell, event.shiftKey)
                      }}
                      onPointerEnter={(event) => {
                        if (dragging.current && event.buttons === 1)
                          select(cell, true)
                      }}
                    >
                      {text}
                    </div>
                  )
                }
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
