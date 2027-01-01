// ANSI B pattern, in drafting grid coordinates. Keep the cells independently
// editable, with pipe-delimited rows for approvals and revision history.
function Cell({
  x,
  y,
  w,
  h,
  caption,
  value,
  size = 14,
}: {
  x: number
  y: number
  w: number
  h: number
  caption?: string
  value?: string
  size?: number
}) {
  const text = value ?? ''
  const lines = text.split('\n')
  const head = caption ? 9 : 0
  const font = Math.min(
    size,
    ((h - head) / lines.length) * 0.87,
    ((w - 6) / Math.max(1, ...lines.map((s) => s.length))) * 1.65
  )
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill="none"
        stroke="currentColor"
        strokeWidth=".85"
      />
      {caption && (
        <text x={x + 3} y={y + 8} fontSize={8} textAnchor="start">
          {caption}
        </text>
      )}
      {lines.map((line, i) => (
        <text
          key={y + i * font}
          x={x + w / 2}
          y={
            y +
            head +
            (h - head) / 2 +
            (i - (lines.length - 1) / 2) * font * 1.12 +
            font * 0.35
          }
          fontSize={font}
        >
          {line}
        </text>
      ))}
    </g>
  )
}
function Rows({
  x,
  y,
  widths,
  h,
  rows,
  size,
}: {
  x: number
  y: number
  widths: number[]
  h: number
  rows: string[]
  size: number
}) {
  return (
    <g>
      {rows.map((row, i) => {
        const columns = row.split('|')
        return (
          <g key={y + i * h}>
            {widths.map((w, j) => (
              <Cell
                key={x + widths.slice(0, j).reduce((a, b) => a + b, 0)}
                x={x + widths.slice(0, j).reduce((a, b) => a + b, 0)}
                y={y + h * i}
                w={w}
                h={h}
                size={size}
                value={columns[j]}
              />
            ))}
          </g>
        )
      })}
    </g>
  )
}
export function SheetFrame({ fields: f }: { fields: Record<string, string> }) {
  const approvals = (f.approvals || '').split('\n')
  return (
    <g textAnchor="middle">
      <g fill="none" stroke="currentColor">
        <rect x="20" y="21" width="1968" height="1263" strokeWidth=".8" />
        <rect x="49" y="50" width="1910" height="1205" strokeWidth="2" />
      </g>
      {[21, 1255].map((y) => (
        <g key={y}>
          {Array.from({ length: 8 }, (_, i) => (
            <Cell
              key={8 - i}
              x={49 + (i * 1910) / 8}
              y={y}
              w={1910 / 8}
              h={29}
              value={String(8 - i)}
              size={18}
            />
          ))}
        </g>
      ))}
      {[20, 1959].map((x) => (
        <g key={x}>
          {Array.from('DCBA', (v, i) => (
            <Cell
              key={v}
              x={x}
              y={50 + (i * 1205) / 4}
              w={29}
              h={1205 / 4}
              value={v}
              size={18}
            />
          ))}
        </g>
      ))}
      {f.legend && (
        <g transform="translate(82 84)">
          <path
            d="M-14 0L0 -14L14 0L0 14Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <text x="26" y="5" textAnchor="start" fontSize="14">
            {f.legend}
          </text>
        </g>
      )}
      <Cell x={1458} y={50} w={501} h={17} size={11} value="REVISIONS" />
      <Rows
        x={1458}
        y={67}
        widths={[30, 36, 235, 82, 58, 60]}
        h={20}
        size={10}
        rows={[
          'REV.|ECO|DESCRIPTION|REVISED BY|DATE|APPROVED',
          ...(f.revisions || '').split('\n'),
        ]}
      />
      <g transform="translate(1342 1086)">
        <rect
          width="617"
          height="169"
          fill="white"
          stroke="currentColor"
          strokeWidth="1.7"
        />
        <Cell x={0} y={0} w={617} h={21} size={8} value={f.notice} />
        <Cell
          x={0}
          y={21}
          w={199}
          h={12}
          size={8}
          value={f.general || 'UNLESS OTHERWISE SPECIFIED'}
        />
        <Cell x={0} y={33} w={88} h={44} size={7.5} value={f.standard} />
        <g
          transform="translate(22 91)"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        >
          <circle r="10" />
          <circle r="5" />
          <path d="M24 -5L46 -10V10L24 5Z" />
          <path
            d="M-14 0H52M0 -13V13"
            strokeDasharray="9 2 2 2"
            strokeWidth=".7"
          />
        </g>
        <Cell x={88} y={33} w={111} h={74} size={8.5} value={f.tolerances} />
        <Rows
          x={199}
          y={21}
          h={17.2}
          size={7.5}
          widths={[42, 32, 32]}
          rows={[
            '|NAME|DATE',
            ...['CAD', 'DRAWN', 'CHECKED', 'APPROVED'].map(
              (role, i) => approvals[i] || role
            ),
          ]}
        />
        <Cell
          x={0}
          y={107}
          w={305}
          h={30}
          caption="MATERIAL"
          value={f.material}
        />
        <Cell x={0} y={137} w={305} h={32} caption="FINISH" value={f.finish} />
        <Cell x={305} y={21} w={138} h={45} size={9} value={f.address} />
        <text
          x={530}
          y={50}
          fontStyle="italic"
          fontWeight="900"
          fontSize={Math.min(31, 230 / Math.max(1, f.company?.length || 0))}
          fill="#e46522"
        >
          {f.company}
        </text>
        <text x={530} y={62} fontSize="9" letterSpacing=".8">
          {f.division}
        </text>
        <Cell
          x={305}
          y={66}
          w={312}
          h={29}
          caption="PROJECT"
          value={f.project}
        />
        <Cell x={305} y={95} w={312} h={29} caption="TITLE" value={f.title} />
        <Cell
          x={305}
          y={124}
          w={36}
          h={30}
          caption="SIZE"
          value="B"
          size={18}
        />
        <Cell
          x={341}
          y={124}
          w={241}
          h={30}
          caption="PART #"
          value={f.part}
          size={18}
        />
        <Cell
          x={582}
          y={124}
          w={35}
          h={45}
          caption="REV"
          value={f.rev}
          size={19}
        />
        <Rows
          x={305}
          y={154}
          widths={[101, 72, 104]}
          h={15}
          size={9}
          rows={[
            'WT/LBS ' +
              (f.weight || '') +
              '|SCALE ' +
              (f.scale || 'AS SHOWN') +
              '|SHEET ' +
              (f.sheet || '1 OF 1'),
          ]}
        />
      </g>
    </g>
  )
}
