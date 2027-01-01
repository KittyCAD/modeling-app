import type { ProjectionView } from '@rust/kcl-lib/bindings/ProjectionView'
import { useId, useMemo } from 'react'
import type { Layout, Placement } from './layout'
import { cutLine, geometry } from './projectionGeometry'
import { SheetFrame } from './SheetFrame'

const grid = 2004 / 431.8

function Projection({
  view,
  scale,
  pair,
  active,
}: {
  view: ProjectionView
  scale: number
  pair?: Placement
  active: boolean
}) {
  const id = useId()
  const shape = useMemo(() => geometry(view), [view])
  if (!shape) {
    return view.curves ? (
      <text textAnchor="middle" fontSize="12">
        EMPTY PROJECTION
      </text>
    ) : null
  }
  const { cx, cy, w, h, hatch, paths } = shape
  const s = grid * scale
  const line = pair && cutLine(view.frame, pair.cut.frame, cx, cy)
  const extent = line
    ? ((Math.abs(Math.sin((line.angle * Math.PI) / 180)) * w +
        Math.abs(Math.cos((line.angle * Math.PI) / 180)) * h) *
        s) /
        2 +
      14
    : 0
  return (
    <g color={active ? '#006db7' : '#101214'}>
      <defs>
        <pattern
          id={id}
          patternUnits="userSpaceOnUse"
          width={7 / s}
          height={7 / s}
        >
          <path
            d={`M0 0L${7 / s} ${7 / s}`}
            stroke="currentColor"
            strokeWidth={0.85 / s}
          />
        </pattern>
      </defs>
      <g transform={`scale(${s} ${-s}) translate(${-cx} ${-cy})`}>
        {hatch && <path d={hatch} fillRule="evenodd" fill={`url(#${id})`} />}
        {paths.map(({ d, hidden }, i) => (
          <path
            key={view.bodyId + ':' + i}
            d={d}
            fill="none"
            stroke="currentColor"
            strokeWidth={(hidden ? 0.85 : 1.55) / s}
            strokeDasharray={hidden ? `${5 / s} ${3 / s}` : undefined}
          />
        ))}
      </g>
      {line && pair && (
        <g
          transform={`translate(${line.x * s} ${line.y * s}) rotate(${line.angle})`}
        >
          <path
            d={`M0 ${-extent}V${extent}`}
            stroke="currentColor"
            strokeWidth={1.6}
            strokeDasharray="21 4 4 4"
          />
          {[-extent, extent].map((y) => (
            <g key={y} transform={`translate(0 ${y})`}>
              <path d="M22 0H0" stroke="currentColor" strokeWidth="2" />
              <path d="M0 0L11 -3V3Z" fill="currentColor" />
              <text
                transform={`translate(33 0) rotate(${-line.angle})`}
                y={5}
                textAnchor="middle"
                fontSize={16}
                fontWeight="bold"
              >
                {pair.letter}
              </text>
            </g>
          ))}
        </g>
      )}
      {view.annotations?.map(({ id, tip, secondTip, label, text }) => {
        const x = (label[0] - cx) * s,
          y = (cy - label[1]) * s
        return (
          <g key={id}>
            {(secondTip ? [tip, secondTip] : [tip]).map(([a, b]) => (
              <g key={a + ',' + b}>
                <line
                  x1={(a - cx) * s}
                  y1={(cy - b) * s}
                  x2={x}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
                <circle
                  cx={(a - cx) * s}
                  cy={(cy - b) * s}
                  r="2.6"
                  fill="currentColor"
                />
              </g>
            ))}
            <text
              x={x}
              y={y - 3}
              fontSize={14}
              textAnchor={label[0] < tip[0] ? 'end' : 'start'}
              stroke="white"
              strokeWidth="3"
              paintOrder="stroke"
              fill="currentColor"
            >
              {text}
            </text>
          </g>
        )
      })}
    </g>
  )
}

export function ProjectionSheet({
  layout,
  selected,
}: {
  layout: Layout
  selected?: string
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="431.8mm"
      height="279.4mm"
      viewBox="0 0 2004 1298"
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        color: '#101214',
        fontFamily: 'Arial, sans-serif',
      }}
      fill="currentColor"
    >
      <title>{layout.fields.title || 'Drawing'}</title>
      <rect width="2004" height="1298" fill="white" />
      <SheetFrame fields={layout.fields} />
      {layout.dividers.map(([x1, y1, x2, y2]) => (
        <line
          key={[x1, y1, x2, y2].join(',')}
          x1={x1 * grid}
          y1={y1 * grid}
          x2={x2 * grid}
          y2={y2 * grid}
          stroke="currentColor"
          strokeWidth={1.3}
        />
      ))}
      {layout.views.map((pair) => {
        const { x, y, gap, scale, name, letter } = pair
        return (
          <g
            key={[name, letter, x, y].join(',')}
            transform={`translate(${x * grid} ${y * grid})`}
          >
            <title>{`${name} · Section ${letter}-${letter}`}</title>
            <Projection
              view={pair.parent}
              pair={pair}
              scale={scale}
              active={selected === name}
            />
            <text
              x={gap * grid * 0.8}
              y={-97}
              textAnchor="middle"
              fontSize={21}
              fontWeight="bold"
            >
              {name}
            </text>
            <g transform={`translate(${gap * grid} 0)`}>
              <Projection
                view={pair.cut}
                scale={scale}
                active={selected === `${name}/${letter}`}
              />
              <text
                y={85}
                textAnchor="middle"
                fontSize={17}
                textDecoration="underline"
              >{`SECTION ${letter}-${letter}`}</text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}
