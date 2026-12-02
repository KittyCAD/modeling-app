import { useEffect, useRef, useState } from 'react'
import {
  useTransformComponent,
  type ReactZoomPanPinchContextState,
} from 'react-zoom-pan-pinch'
import {
  pixelsPerUnit,
  RULER_SIZE,
  rulerTicks,
} from '@src/lib/kcl/drawings/rulers'
import type { DrawingSheet } from '@src/lib/kcl/drawings/executor'
import { baseUnitLabels } from '@src/lib/settings/settingsTypes'
import styles from './DrawingRulers.module.css'

const readTransform = ({ state }: ReactZoomPanPinchContextState) => ({
  ...state,
})

const rulerNumberFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 3,
})

/** Fixed viewport rulers measure from the sheet's top-left corner as the canvas moves beneath them. */
export function DrawingRulers({ sheet }: { sheet: DrawingSheet }) {
  const root = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const { scale, positionX, positionY } = useTransformComponent(readTransform)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const mixedUnits = sheet.width.unit !== sheet.height.unit
  const axes = [
    {
      id: 'horizontal',
      length: Math.max(0, size.width - RULER_SIZE),
      origin: positionX,
      extent: sheet.width,
    },
    {
      id: 'vertical',
      length: Math.max(0, size.height - RULER_SIZE),
      origin: positionY - RULER_SIZE,
      extent: sheet.height,
    },
  ] as const
  return (
    <div ref={root} className={styles.rulers}>
      {axes.map(({ id, length, origin, extent }) => {
        const horizontal = id === 'horizontal'
        const pixelsPerTickUnit = scale * pixelsPerUnit(extent.unit)
        const labelClearsUnit = (position: number) =>
          !mixedUnits || (horizontal ? length - position : position) >= 42
        const edges = [0, extent.value]
          .map((value) => ({
            value,
            position: origin + value * pixelsPerTickUnit,
          }))
          .filter((edge) => edge.position >= 0 && edge.position <= length)
        return (
          <svg
            key={id}
            role="img"
            aria-label={`${horizontal ? 'Top' : 'Right'} ruler in ${baseUnitLabels[extent.unit].toLowerCase()}`}
            className={horizontal ? styles.topRuler : styles.rightRuler}
            width={horizontal ? length : RULER_SIZE}
            height={horizontal ? RULER_SIZE : length}
          >
            {rulerTicks(length, origin, pixelsPerTickUnit).map(
              ({ position, value, major }) => (
                <g
                  key={value}
                  transform={
                    horizontal
                      ? `translate(${position},0)`
                      : `translate(0,${position})`
                  }
                >
                  <line
                    x1={0}
                    y1={horizontal ? RULER_SIZE : 0}
                    x2={horizontal ? 0 : major ? 9 : 4}
                    y2={horizontal ? RULER_SIZE - (major ? 9 : 4) : 0}
                  />
                  {major &&
                    labelClearsUnit(position) &&
                    !edges.some(
                      (edge) => Math.abs(edge.position - position) < 48
                    ) && (
                      <text
                        x={horizontal ? 3 : 15}
                        y={horizontal ? 10 : 3}
                        transform={horizontal ? undefined : 'rotate(90 15 3)'}
                      >
                        {rulerNumberFormat.format(value)}
                      </text>
                    )}
                </g>
              )
            )}
            {edges.map(({ value, position }) => (
              <g
                key={value}
                className={styles.sheetEdge}
                transform={
                  horizontal
                    ? `translate(${position},0)`
                    : `translate(0,${position})`
                }
              >
                <line
                  x1={0}
                  y1={0}
                  x2={horizontal ? 0 : RULER_SIZE}
                  y2={horizontal ? RULER_SIZE : 0}
                />
                {labelClearsUnit(position) && (
                  <text
                    x={horizontal ? (value === 0 ? 3 : -3) : 15}
                    y={horizontal ? 10 : value === 0 ? 3 : -3}
                    textAnchor={value === 0 ? 'start' : 'end'}
                    transform={
                      horizontal
                        ? undefined
                        : `rotate(90 15 ${value === 0 ? 3 : -3})`
                    }
                  >
                    {rulerNumberFormat.format(value)}
                  </text>
                )}
              </g>
            ))}
            {mixedUnits && (
              <text
                x={horizontal ? Math.max(0, length - 4) : RULER_SIZE / 2 + 2}
                y={10}
                textAnchor={horizontal ? 'end' : 'middle'}
                fontWeight={600}
              >
                {extent.unit}
              </text>
            )}
          </svg>
        )
      })}
      <span className={styles.rulerUnit}>
        {mixedUnits ? 'mixed' : sheet.width.unit}
      </span>
    </div>
  )
}
