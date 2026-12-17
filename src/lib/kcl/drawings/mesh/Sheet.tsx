import { useId, type PointerEvent, type RefObject } from 'react'
import {
  label,
  ratio,
  type Paper,
  type Placed,
} from '@src/lib/kcl/drawings/mesh/views'
import zoo from '@public/zoo-logo.svg?raw'

const mark =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(zoo.replaceAll('fill="white"', 'fill="#152436"'))
const ink = '#152436'
const accent = '#28557a'
function TitleBlock({
  paper,
  views,
  title,
}: {
  paper: Paper
  views: Placed[]
  title: string
}) {
  const { width: w, height: h } = paper
  const same = views.every((v) => v.scale === views[0].scale)
  const k = Math.min(1, (w - 20) / 281)
  const span = (w - 20) / k
  const extra = span - 240
  return (
    <g transform={'translate(10 ' + (h - 10 - 25 * k) + ') scale(' + k + ')'}>
      <path
        d={
          'M0 0H' +
          span +
          'M41 0V25M' +
          extra +
          ' 0V25m110-25v25m44-25v25m46-25v25M' +
          extra +
          ' 12.5h240'
        }
        stroke={ink}
        strokeWidth=".38"
        fill="none"
      />
      <image href={mark} x="6" y="7.5" width="29" height="10" />
      {extra > 80 && (
        <g transform="translate(48 0)">
          <text y="9" fontSize="3.1" fontWeight="bold" letterSpacing=".35">
            MESH PROJECTION
          </text>
          <text y="17" fontSize="2.85">
            REFERENCE ONLY · DO NOT SCALE
          </text>
        </g>
      )}
      <g transform={'translate(' + extra + ' 0)'}>
        {[
          'TITLE',
          'SCALE',
          'UNITS',
          'SHEET',
          'SOURCE',
          'FORMAT',
          'PROJECTION',
          'REV',
        ].map((name, i) => {
          const value = [
            title,
            same ? ratio(views[0].scale) : 'AS SHOWN',
            'mm',
            paper.page,
            'glTF 2.0',
            paper.name,
            'ORTHOGRAPHIC',
            'A',
          ][i]
          return (
            <g
              key={name}
              transform={
                'translate(' +
                [3, 113, 157, 203][i % 4] +
                ' ' +
                (i < 4 ? 0 : 12.5) +
                ')'
              }
            >
              <text y="4.25" fill="#556371" fontSize="2.7" letterSpacing=".35">
                {name}
              </text>
              <text
                y="10.1"
                fontSize={
                  i === 0 ? Math.min(4.8, 170 / Math.max(1, value.length)) : 4
                }
                fontWeight="bold"
              >
                {value}
              </text>
            </g>
          )
        })}
      </g>
    </g>
  )
}
function Frame({ paper }: { paper: Paper }) {
  const { width: w, height: h } = paper
  return (
    <g fontSize="3.3" textAnchor="middle" fill="#394959">
      <rect
        x="10"
        y="10"
        width={w - 20}
        height={h - 20}
        fill="none"
        stroke={ink}
        strokeWidth=".55"
      />
      {Array.from({ length: 6 }, (_, i) => {
        const step = (w - 20) / 6,
          x = 10 + step * (i + 0.5)
        return (
          <g key={i}>
            {i > 0 && (
              <path
                d={'M' + (x - step / 2) + ' 4v6m0 ' + (h - 20) + 'v6'}
                stroke={ink}
                strokeWidth=".29"
              />
            )}
            <text x={x} y="7">
              {6 - i}
            </text>
            <text x={x} y={h - 4.1}>
              {6 - i}
            </text>
          </g>
        )
      })}
      {Array.from({ length: 4 }, (_, i) => {
        const step = (h - 20) / 4,
          y = 10 + step * (i + 0.5)
        return (
          <g key={i}>
            {i > 0 && (
              <path
                d={'M4 ' + (y - step / 2) + 'h6m' + (w - 20) + ' 0h6'}
                stroke={ink}
                strokeWidth=".29"
              />
            )}
            <text x="5.7" y={y + 1}>
              {'DCBA'[i]}
            </text>
            <text x={w - 5.7} y={y + 1}>
              {'DCBA'[i]}
            </text>
          </g>
        )
      })}
    </g>
  )
}
function CuttingPlane({ front, views }: { front: Placed; views: Placed[] }) {
  const section = views.find((v) => v.direction === 'Right' && v.cut !== null)
  if (
    !section ||
    front.direction !== 'Front' ||
    front.cut !== null ||
    !front.d ||
    section.cut === null
  )
    return null
  const x = front.w * (section.cut / 100 - 0.5)
  const y = front.h / 2 + 3.4
  const letter = label(section, views).slice(-1)
  return (
    <g
      transform={'translate(' + x + ' 0)'}
      fill={accent}
      stroke={accent}
      strokeWidth=".38"
    >
      <path d={'M0 ' + -y + 'V' + y} strokeDasharray="8 1.5 1.5 1.5" />
      {[-y, y].map((end) => (
        <g key={end} transform={'translate(0 ' + end + ')'}>
          <path d="M0 0h9M0 0l3.6 -0.75v1.5z" />
          <text
            stroke="white"
            paintOrder="stroke"
            strokeWidth="1.1"
            x="10.5"
            y="1.5"
            fontSize="4.3"
            fontWeight="bold"
          >
            {letter}
          </text>
        </g>
      ))}
    </g>
  )
}
function Art({ v }: { v: Placed }) {
  const pattern = 'hatch-' + useId().replaceAll(':', '')
  const { w, h, d, scale } = v
  if (!d)
    return (
      <text textAnchor="middle" fontSize="4" fill="#526886">
        Projecting…
      </text>
    )
  return (
    <>
      {d.image && (
        <image
          href={d.image}
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          preserveAspectRatio="none"
        />
      )}
      <g
        transform={'scale(' + scale + ')'}
        stroke={ink}
        strokeWidth={0.48 / scale}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {v.hidden && (
          <path
            d={d.hidden}
            stroke="#758494"
            strokeWidth={0.28 / scale}
            strokeDasharray={2 / scale + ' ' + 1.2 / scale}
          />
        )}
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
        <path d={d.sectionEdges} strokeWidth={0.62 / scale} />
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
            strokeWidth={0.31 / scale}
          />
        </pattern>
      ))}
      {v.note && (
        <g fill={accent}>
          <path
            d={'M' + w * 0.21 + ' ' + -h * 0.25 + 'l8 -8h13'}
            fill="none"
            stroke={accent}
            strokeWidth=".38"
          />
          <circle cx={w * 0.21} cy={-h * 0.25} r="1" />
          <text
            x={w * 0.21 + 9}
            y={-h * 0.25 - 9.5}
            fontSize="4"
            stroke="white"
            strokeWidth="1.3"
            paintOrder="stroke"
          >
            {v.note}
          </text>
        </g>
      )}
    </>
  )
}
interface SheetProps {
  svg: RefObject<SVGSVGElement | null>
  paper: Paper
  title: string
  views: Placed[]
  selected: number
  showSelection: boolean
  onPick: (e: PointerEvent<SVGGElement>, v: Placed) => void
}
export function Sheet({
  svg,
  paper,
  title,
  views,
  selected,
  onPick,
  showSelection,
}: SheetProps) {
  const { width, height } = paper
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      ref={svg}
      aria-label="Drawing sheet"
      width={width + 'mm'}
      height={height + 'mm'}
      viewBox={'0 0 ' + width + ' ' + height}
      fontFamily="Arial, sans-serif"
      fill={ink}
    >
      <rect width={width} height={height} fill="#fff" />
      <Frame paper={paper} />
      {views.map((v) => {
        const name = label(v, views)
        const selectedNow = showSelection && selected === v.id
        return (
          <g
            key={v.id}
            transform={'translate(' + v.cx + ' ' + v.cy + ')'}
            className="projection-hit"
            aria-label={name + ' view'}
            onPointerDown={(e) => onPick(e, v)}
          >
            <Art v={v} />
            <CuttingPlane front={v} views={views} />
            {v.d && (
              <g
                transform={
                  'translate(0 ' +
                  (v.h / 2 + (v.direction === 'Front' ? 10 : 8)) +
                  ')'
                }
                fontSize="4.3"
                textAnchor="middle"
              >
                <text letterSpacing=".48" fontWeight="bold">
                  {name.toUpperCase()}
                </text>
                <text y="5.6" fontSize="3.5" fill="#526479">
                  {ratio(v.scale)}
                </text>
              </g>
            )}
            <rect
              data-ui="view"
              x={-v.w / 2 - 5}
              y={-v.h / 2 - 5}
              width={v.w + 10}
              height={v.h + 22}
              fill="transparent"
              stroke={selectedNow ? '#3273ea' : 'transparent'}
              strokeWidth=".4"
              strokeDasharray="2 1.4"
              rx="1.5"
              style={{ cursor: 'move' }}
            />
          </g>
        )
      })}
      <TitleBlock paper={paper} title={title} views={views} />
    </svg>
  )
}
