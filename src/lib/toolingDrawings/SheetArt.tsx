import { useEffect, useId, type PointerEvent } from 'react'
import {
  placed,
  newView,
  ratio,
  useProjections,
  type Placed,
} from '@src/lib/kcl/drawings/mesh/views'
import {
  cutPercent,
  projectedLabel,
  type Assembly,
} from '@src/lib/toolingDrawings/assembly'
import type { Drawing, Pair } from '@src/lib/toolingDrawings/document'

const ink = '#152436'
const accent = '#2b5877'
const rule = { stroke: ink, strokeWidth: 0.24, fill: 'none' }
type Row = {
  height: number
  cells: readonly { label: string; value: string; width: number }[]
}
function Table({
  table,
}: {
  table: { at: readonly number[]; width: number; rows: readonly Row[] }
}) {
  let y = table.at[1]
  return (
    <g textAnchor="middle">
      {table.rows.map(({ cells, height }, i) => {
        const top = y
        y += height
        let x = table.at[0]
        const unit = table.width / cells.reduce((sum, c) => sum + c.width, 0)
        return (
          <g key={i}>
            {cells.map(({ label, value, width }, j) => {
              const left = x
              const w = width * unit
              x += w
              const font = Math.min(
                height * 0.52,
                (w - 2) / Math.max(1, value.length * 0.67)
              )
              return (
                <g key={j} transform={'translate(' + left + ' ' + top + ')'}>
                  <rect width={w} height={height} {...rule} />
                  {label && (
                    <text
                      x="0.9"
                      y="2.3"
                      fontSize="1.8"
                      textAnchor="start"
                      fill={accent}
                    >
                      {label}
                    </text>
                  )}
                  <text
                    x={w / 2}
                    y={height / 2 + (label ? 1 : 0) + font * 0.34}
                    fontSize={font}
                    fontWeight={height > 6 ? 600 : 500}
                  >
                    {value}
                  </text>
                </g>
              )
            })}
          </g>
        )
      })}
    </g>
  )
}

export function Border({ drawing }: { drawing: Drawing }) {
  const { width: w, height: h, titleBlock, revisions, dividers } = drawing
  const dx = (w - 20) / 8,
    dy = (h - 20) / 4
  const rows = [
    {
      height: revisions.height,
      cells: [{ label: '', value: 'REVISIONS', width: 1 }],
    },
    ...[revisions.columns, ...revisions.entries].map((row) => ({
      height: revisions.height,
      cells: row.map((value, i) => ({
        label: '',
        value,
        width: revisions.widths[i],
      })),
    })),
  ]
  return (
    <>
      <rect width={w} height={h} fill="white" />
      <rect
        x="10"
        y="10"
        width={w - 20}
        height={h - 20}
        {...rule}
        strokeWidth=".42"
      />
      <g fontSize="4.3" textAnchor="middle" fill={ink}>
        {Array.from({ length: 8 }, (_, i) => {
          const x = 10 + i * dx
          return (
            <g key={i}>
              {i > 0 && (
                <path
                  {...rule}
                  d={'M' + x + ' 4V10M' + x + ' ' + (h - 10) + 'v6'}
                />
              )}
              <text x={x + dx / 2} y={7.8}>
                {8 - i}
              </text>
              <text x={x + dx / 2} y={h - 4.1}>
                {8 - i}
              </text>
            </g>
          )
        })}
        {Array.from('DCBA', (label, i) => {
          const y = 10 + i * dy
          return (
            <g key={label}>
              {i > 0 && (
                <path
                  {...rule}
                  d={'M4 ' + y + 'h6M' + (w - 10) + ' ' + y + 'h6'}
                />
              )}
              <text x="5.6" y={y + dy / 2 + 1.6}>
                {label}
              </text>
              <text x={w - 5.6} y={y + dy / 2 + 1.6}>
                {label}
              </text>
            </g>
          )
        })}
      </g>
      {dividers.map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} {...rule} />
      ))}
      <path d="M12 13.5l1.5-2 1.5 2-1.5 2z" fill={ink} />
      <text x="16" y="14.4" fontSize="2.6" fontWeight="bold">
        MESH APPROXIMATION
      </text>
      <text x="16" y="17.9" fontSize="2.3">
        REFERENCE ONLY / DO NOT SCALE
      </text>
      <Table table={{ ...revisions, rows }} />
      <Table table={titleBlock} />
    </>
  )
}

function Plane({ pair, w, h }: { pair: Pair; w: number; h: number }) {
  const x = w * (pair.depth / 100 - 0.5)
  const half = h / 2 + 3.1
  const sign = pair.direction === 'Left' ? 1 : -1
  return (
    <g>
      <path
        d={
          'M' +
          (-w / 2 - 2) +
          ' 0h' +
          (w + 4) +
          'M0 ' +
          (-h / 2 - 2) +
          'v' +
          (h + 4)
        }
        {...rule}
        strokeDasharray="5 1 1 1"
      />
      <g transform={'translate(' + x + ' 0)'}>
        <path
          d={'M0 ' + -half + 'V' + half}
          stroke={ink}
          strokeWidth=".39"
          strokeDasharray="8 1.2 1.5 1.2"
        />
        {[-half, half].map((y) => (
          <g key={y} transform={'translate(0 ' + y + ')'}>
            <path
              d="M0 0H10M6 -.95L12 0 6 .95Z"
              stroke={ink}
              strokeWidth=".32"
              transform={'scale(' + sign + ' 1)'}
            />
            <text
              x={sign * 15.3}
              y="1.2"
              fontSize="3.6"
              fontWeight="bold"
              textAnchor="middle"
            >
              {pair.letter}
            </text>
          </g>
        ))}
      </g>
    </g>
  )
}
function Leaders({
  pair,
  diameter,
  originZ,
}: {
  pair: Pair
  diameter: number
  originZ: number
}) {
  return (
    <g textAnchor="middle">
      {pair.labels.map((label) => {
        const xy = projectedLabel(pair, label, diameter, originZ)
        if (!xy) return null
        const { x, y, cx, cy } = xy
        const font = label.size * pair.scale
        const h = font * 1.35
        const w =
          font * (label.text.length * 0.57 + 0.9) + (label.flat ? h * 1.4 : 0)
        const side = cx > x ? 1 : -1
        const edge = cx - (side * w) / 2
        const knee = Math.abs(cx - x) > w / 2 + 3 ? edge - side * 2.7 : cx
        return (
          <g key={label.index}>
            <path
              d={'M' + x + ' ' + y + 'L' + knee + ' ' + cy + 'H' + cx}
              {...rule}
            />
            <circle cx={x} cy={y} r={0.62 * pair.scale} />
            <g transform={'translate(' + cx + ' ' + cy + ')'}>
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                {...rule}
                fill="white"
              />
              {label.flat && (
                <path
                  transform={'translate(' + -w / 2 + ' 0) scale(' + h + ')'}
                  d="M1.4 -.5v1M.2 .22l.35 -.44h.7L.9 .22z"
                  {...rule}
                  strokeWidth=".07"
                />
              )}
              <text
                x={label.flat ? h * 0.7 : 0}
                y={font * 0.35}
                fontSize={font}
              >
                {label.text}
              </text>
            </g>
          </g>
        )
      })}
    </g>
  )
}
export type Side = 'endAt' | 'cutAt'
export interface Selection {
  index: number
  side: Side
}
export function PairArt({
  pair,
  index,
  built,
  selected,
  onPick,
  onStatus,
}: {
  pair: Pair
  index: number
  built: Assembly
  selected?: Side
  onPick: (e: PointerEvent<SVGGElement>, selection: Selection) => void
  onStatus: (index: number, status: string) => void
}) {
  const { scale, hatch, letter } = pair
  const views = [
    newView(0, 'Front', scale),
    newView(1, pair.direction, scale, cutPercent(pair), hatch),
  ]
  const { cache, busy, error } = useProjections(built.model, views)
  const [end, cut] = views.map((view) => placed(view, cache))
  const status = error || (busy ? 'Projecting' : '')
  useEffect(() => onStatus(index, status), [onStatus, index, status])
  return (
    <g aria-label={pair.name}>
      {[end, cut].map((v) => {
        const side = v.id === 0 ? 'endAt' : 'cutAt'
        const [x, y] = pair[side]
        const isEnd = side === 'endAt'
        const hw = isEnd ? v.w / 2 + 3 : Math.max(v.w / 2 + 3, 62 * scale)
        const hh = isEnd ? v.h / 2 + 5 : Math.max(v.h / 2 + 6, 21 * scale)
        return (
          <g
            key={side}
            transform={'translate(' + x + ' ' + y + ')'}
            className="projection-hit"
            onPointerDown={(e) => onPick(e, { index, side })}
          >
            <Art v={v} weight={0.58} />
            {v.d &&
              (isEnd ? (
                <Plane pair={pair} w={v.w} h={v.h} />
              ) : (
                <>
                  <path
                    d={'M' + (-v.w / 2 - 4) + ' 0h' + (v.w + 8)}
                    {...rule}
                    strokeDasharray="8 1.2 1 1.2"
                  />
                  {pair.annotations && (
                    <Leaders
                      pair={pair}
                      diameter={v.d.depth}
                      originZ={built.originZ}
                    />
                  )}
                  <g fontWeight="bold" textAnchor="middle">
                    <text
                      x={pair.titleOffset[0] * scale}
                      y={pair.titleOffset[1] * scale}
                      fontSize={4.6 * scale}
                    >
                      {pair.name.toUpperCase()}
                    </text>
                    <text
                      x={pair.captionOffset[0] * scale}
                      y={pair.captionOffset[1] * scale}
                      fontSize={3.7 * scale}
                    >
                      SECTION {letter}-{letter}
                      {scale !== 1 && '  (' + ratio(scale) + ')'}
                    </text>
                  </g>
                </>
              ))}
            <rect
              data-ui="select"
              x={-hw}
              y={-hh}
              width={hw * 2}
              height={hh * 2}
              fill="transparent"
              stroke={selected === side ? '#2469dd' : 'transparent'}
              strokeWidth=".42"
              strokeDasharray="2 1.5"
              rx="1"
              style={{ cursor: 'move' }}
            />
          </g>
        )
      })}
    </g>
  )
}

function Art({ v, weight = 1 }: { v: Placed; weight?: number }) {
  const pattern = 'hatch-' + useId().replaceAll(':', '')
  const { d, scale } = v
  if (!d)
    return (
      <text textAnchor="middle" fontSize="4" fill="#526886">
        Projecting…
      </text>
    )
  return (
    <>
      <g
        transform={'scale(' + scale + ')'}
        stroke={ink}
        strokeWidth={(0.48 * weight) / scale}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d={d.visible} />
        {d.caps.map((cap, i) => (
          <g key={i} fillRule="evenodd">
            <path d={cap} fill="white" stroke="none" />
            {v.hatch && (
              <path
                d={cap}
                fill={'url(#' + pattern + (i % 2) + ')'}
                stroke="none"
              />
            )}
          </g>
        ))}
        <path d={d.sectionEdges} strokeWidth={(0.62 * weight) / scale} />
      </g>
      {[45, -45].map((rot, i) => (
        <pattern
          id={pattern + i}
          key={rot}
          width={2.2 / scale}
          height={2.2 / scale}
          patternTransform={'rotate(' + rot + ')'}
          patternUnits="userSpaceOnUse"
        >
          <line
            y1="0"
            y2={2.2 / scale}
            x1={1 / scale}
            x2={1 / scale}
            stroke={accent}
            strokeWidth={(0.31 * weight) / scale}
          />
        </pattern>
      ))}
    </>
  )
}
