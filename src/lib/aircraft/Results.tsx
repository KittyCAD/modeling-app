import { ActionButton } from '@src/components/ActionButton'
import { reportRejection } from '@src/lib/trap'
import { useMemo, useState, useEffect } from 'react'
import {
  analyze,
  planform,
  shortlist,
  searchPairs,
  profiles,
  speedSweep,
  minimumPower,
} from '@src/lib/aircraft/analysis'
import { type Aircraft, sparMargin } from '@src/lib/aircraft/design'
import styles from './Aircraft.module.css'

interface Study {
  d: Aircraft
  readOnly?: boolean
  baseline?: Aircraft
  change: (edit: Partial<Aircraft>) => void
}
const fixed = (value?: number, digits = 1) =>
  value === undefined ? '–' : value.toFixed(digits)

export function Metrics({ d, baseline }: Study) {
  const result = analyze(d)
  const reference = baseline && analyze(baseline)
  const metrics: [
    string,
    string,
    number | undefined,
    number | undefined,
    number,
  ][] = [
    ['Lift / drag', '', result.ratio, reference?.ratio, 1],
    ['Cruise power', 'W', result.watts, reference?.watts, 1],
    ['Endurance', 'min', result.minutes, reference?.minutes, 0],
    ['Still-air range', 'km', result.range, reference?.range, 1],
  ]
  return (
    <div>
      <div className={styles.metrics}>
        {metrics.map(([label, unit, value, original, digits]) => (
          <div key={label}>
            <div className="text-2">{label}</div>
            <strong>
              {fixed(value, digits)} <small>{unit}</small>
            </strong>
            {baseline && (
              <div className={styles.delta}>
                {value !== undefined && original !== undefined
                  ? `${value > original ? '+' : ''}${fixed(value - original, digits)} ${unit} vs pin`
                  : 'No comparison'}
              </div>
            )}
          </div>
        ))}
      </div>
      {result.error && (
        <div role="status" className={styles.alert}>
          {result.error}. Try another speed or wing area.
        </div>
      )}
    </div>
  )
}

export function AirfoilTable({
  d,
  change,
  exportPairs,
  active,
  readOnly,
}: Study & {
  active: boolean
  exportPairs: (rows: ReturnType<typeof shortlist>) => void
}) {
  const [mix, setMix] = useState(false)
  const [pairs, setPairs] = useState<{
    target: Aircraft
    rows: ReturnType<typeof shortlist>
  }>()
  useEffect(() => {
    if (!mix || !active) return
    const controller = new AbortController()
    searchPairs(d, controller.signal)
      .then((rows) => {
        if (rows && !controller.signal.aborted) setPairs({ target: d, rows })
      })
      .catch(reportRejection)
    return () => controller.abort()
  }, [d, mix, active])
  const single = useMemo(
    () => (active && !mix ? shortlist(d) : undefined),
    [d, mix, active]
  )
  const options = mix ? (pairs?.target === d ? pairs.rows : undefined) : single
  const matching = options?.filter((item) => item.eligible)
  return (
    <div className={styles.report}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p>
          {d.speed} m/s · {d.mass} kg ·{' '}
          {mix ? 'Root / tip' : 'Same section at root and tip'}
        </p>
        <ActionButton
          Element="button"
          size="sm"
          variant="ghost"
          type="button"
          className={styles.link}
          onClick={() => setMix(!mix)}
        >
          {mix
            ? 'Show single profiles'
            : `Search ${(profiles.length ** 2).toLocaleString('en-US')} pairs`}
        </ActionButton>
      </div>
      {options && matching ? (
        <>
          <p role="status">
            {matching.length} of {options.length} fit the spar and match lift.{' '}
            {mix ? 'Top 12 by power.' : 'Sorted by fit and power.'}{' '}
            {mix && (
              <ActionButton
                Element="button"
                size="sm"
                variant="ghost"
                type="button"
                className={styles.link}
                onClick={() => exportPairs(options)}
              >
                Download all pairs CSV
              </ActionButton>
            )}
          </p>
          <table>
            <thead>
              <tr>
                <th>NACA</th>
                <th>Power</th>
                <th>L/D</th>
                <th>Margin</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(mix ? matching.slice(0, 12) : options).map(
                ({ design, result, clearance }) => (
                  <tr
                    key={design.root + design.tip}
                    data-selected={
                      d.root === design.root && d.tip === design.tip
                    }
                  >
                    <th>
                      {design.root}
                      {mix && ' / ' + design.tip}
                    </th>
                    {result.error ? (
                      <td colSpan={2}>{result.error}</td>
                    ) : (
                      <>
                        <td>{fixed(result.watts)} W</td>
                        <td>{fixed(result.ratio)}</td>
                      </>
                    )}
                    <td className={clearance < 0 ? styles.warning : undefined}>
                      {fixed(clearance)} mm
                    </td>
                    <td>
                      <ActionButton
                        Element="button"
                        size="sm"
                        variant="ghost"
                        type="button"
                        className={styles.link}
                        onClick={() =>
                          change({ root: design.root, tip: design.tip })
                        }
                        disabled={readOnly}
                        aria-label={
                          mix
                            ? `Use NACA ${design.root} and ${design.tip}`
                            : `Use NACA ${design.root}`
                        }
                      >
                        Use
                      </ActionButton>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </>
      ) : (
        <p role="status">Comparing root and tip profiles...</p>
      )}
    </div>
  )
}

export function compareCsv(d: Aircraft, rows = shortlist(d)) {
  return [
    'root,tip,speed_m_s,mass_kg,altitude_m,power_W,lift_drag,endurance_min,range_km,spar_clearance_mm,confidence,status',
    ...rows.map(({ design, result, clearance }) =>
      [
        design.root,
        design.tip,
        d.speed,
        d.mass,
        d.altitude,
        result.watts,
        result.ratio,
        result.minutes,
        result.range,
        clearance,
        result.confidence,
        result.error ?? (clearance < 0 ? 'Spar interference' : 'Estimated'),
      ].join(',')
    ),
  ].join('\n')
}

function PowerCurve({ d, change, baseline, readOnly }: Study) {
  const sweep = useMemo(() => speedSweep(d), [d])
  const reference = useMemo(
    () => (baseline ? speedSweep(baseline) : []),
    [baseline]
  )
  const best = minimumPower(sweep)
  const high =
    Math.ceil(
      Math.max(
        10,
        ...[...sweep, ...reference].map((row) => row.result.watts ?? 0)
      ) / 10
    ) * 10
  const x = (speed: number) => 36 + (speed - 6) * 9.5
  const y = (power: number) => 98 - (83 * power) / high
  const curve = (data: typeof sweep) =>
    data
      .map(({ result, speed }, i) =>
        result.watts === undefined
          ? ''
          : `${data[i - 1]?.result.watts === undefined ? 'M' : 'L'}${x(speed)} ${y(result.watts)}`
      )
      .join(' ')
  const selected = analyze(d)
  return (
    <div className={styles.chart}>
      <div className="flex items-center justify-between gap-2">
        <strong>Power vs speed</strong>
        {best && (
          <ActionButton
            Element="button"
            size="sm"
            variant="ghost"
            type="button"
            className={styles.link}
            disabled={readOnly}
            onClick={() => change({ speed: best.speed })}
          >
            Set min power · {best.speed} m/s
          </ActionButton>
        )}
      </div>
      <svg
        viewBox="0 0 405 124"
        role="img"
        aria-label="Estimated electric power in watts versus airspeed"
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <path
              d={`M36 ${y(f * high)}H378`}
              stroke="currentColor"
              opacity=".17"
              strokeDasharray={f ? '3 3' : undefined}
            />
            <text x="30" y={y(f * high) + 4} textAnchor="end">
              {f * high}
            </text>
          </g>
        ))}
        {[6, 12, 18, 24, 30, 36, 42].map((v) => (
          <text key={v} x={x(v)} y="116" textAnchor="middle">
            {v}
          </text>
        ))}
        <text x="386" y="18">
          W
        </text>
        <text x="386" y="116">
          m/s
        </text>
        <path
          d={curve(reference)}
          stroke="#e98a39"
          fill="none"
          strokeWidth="2"
          strokeDasharray="5 3"
        />
        <path d={curve(sweep)} stroke="#3887ea" strokeWidth="2.5" fill="none" />
        <path
          d={`M${x(d.speed)} 10V98`}
          stroke="#3887ea"
          strokeDasharray="3 3"
        />
        {selected.watts !== undefined && (
          <circle cx={x(d.speed)} cy={y(selected.watts)} r="4" fill="#3887ea" />
        )}
      </svg>
      <input
        disabled={readOnly}
        aria-label="Speed on power curve"
        type="range"
        min="6"
        max="42"
        value={d.speed}
        onChange={(event) => change({ speed: +event.target.value })}
      />
    </div>
  )
}

export function FlightReport(props: Study) {
  const { d } = props
  const flight = analyze(d)
  const plan = planform(d)
  const margin = sparMargin(d)
  return (
    <div className={styles.flight}>
      <PowerCurve {...props} />
      <div className={styles.stats}>
        <div>
          <span>Wing area</span>
          <strong>{fixed(plan.area, 3)} m²</strong>
        </div>
        <div>
          <span>Aspect ratio</span>
          <strong>{fixed(plan.aspect)}</strong>
        </div>
        <div>
          <span>Root / tip Re</span>
          <strong>
            {fixed(plan.rootRe / 1000, 0)}k / {fixed(plan.tipRe / 1000, 0)}k
          </strong>
        </div>
        <div>
          <span>Wing angle</span>
          <strong>{fixed(flight.angle)}°</strong>
        </div>
        <div>
          <span>Total drag</span>
          <strong>{fixed(flight.drag, 2)} N</strong>
        </div>
        <div className={margin < 0 ? styles.warning : undefined}>
          <span>Spar margin</span>
          <strong>{fixed(margin)} mm</strong>
        </div>
      </div>
    </div>
  )
}

export function Assumptions({ d }: { d: Aircraft }) {
  const result = analyze(d)
  return (
    <div className={styles.report}>
      <strong>Level flight estimates</strong>
      <p>
        Wing lift balances all-up weight. Twelve strips interpolate NeuralFoil
        tables at local Reynolds number and angle, blending the root and tip
        results. The model uses a sweep correction, uniform downwash and span
        efficiency of 0.82. Points with confidence below 0.70 are omitted.
      </p>
      <p>
        Profile drag {fixed(result.profileDrag, 2)} N · induced drag{' '}
        {fixed(result.inducedDrag, 2)} N · other drag{' '}
        {fixed(result.bodyDrag, 2)} N.
      </p>
      <p>
        Set all-up mass and equivalent drag area under Flight. Fuselage and tail
        edits do not recalculate those inputs. Endurance assumes constant drive
        efficiency and usable battery energy at cruise.
      </p>
      <p>
        Spar margin measures radial clearance in the section planes. Rib blanks
        and spars overlap. Allow for skin, holes, loads and joints before
        fabrication.
      </p>
      <p>
        Use for early comparisons only. No trim, stability, stall, strength or
        flight safety validation.
      </p>
    </div>
  )
}
