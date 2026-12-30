import { ActionButton } from '@src/components/ActionButton'
import { useState } from 'react'
import { planform, polar } from '@src/lib/aircraft/analysis'
import type { Aircraft } from '@src/lib/aircraft/design'
import styles from './Aircraft.module.css'

export function Polars({ d }: { d: Aircraft }) {
  const [alpha, setAlpha] = useState(4)
  const [drag, setDrag] = useState(false)
  const [common, setCommon] = useState(true)
  const { rootRe, tipRe } = planform(d)
  const series = [
    { name: 'Root', code: d.root, re: rootRe, color: '#3887ea' },
    { name: 'Tip', code: d.tip, re: common ? rootRe : tipRe, color: '#e98a39' },
  ].map((item) => {
    const lookup = polar(item.code, item.re)
    const at = (angle: number) => {
      const row = lookup?.(angle)
      if (row && row.confidence >= 0.7) return row
    }
    return {
      ...item,
      at,
      values: Array.from({ length: 27 }, (_, i) => at(i - 8)),
    }
  })
  const field = drag ? 'cd' : 'cl'
  const ys = series.flatMap((s) => s.values.map((v) => v?.[field] ?? 0))
  const low = Math.min(0, ...ys)
  const high = Math.max(0.01, ...ys)
  const x = (a: number) => 46 + (a + 8) * 13
  const y = (v: number) => 106 - (90 * (v - low)) / (high - low)
  const label = (v: number) => v.toFixed(drag ? 3 : 2)
  return (
    <div className={styles.report}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className={styles.segment}>
          <ActionButton
            Element="button"
            size="sm"
            variant="ghost"
            type="button"
            aria-pressed={!drag}
            onClick={() => setDrag(false)}
          >
            Lift coefficient
          </ActionButton>
          <ActionButton
            Element="button"
            size="sm"
            variant="ghost"
            type="button"
            aria-pressed={drag}
            onClick={() => setDrag(true)}
          >
            Drag coefficient
          </ActionButton>
        </div>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={common}
            onChange={() => setCommon(!common)}
          />{' '}
          Match root Re
        </label>
      </div>
      <div className={styles.polar}>
        <div className={styles.chart}>
          <svg
            viewBox="0 0 406 128"
            role="img"
            aria-label="Section coefficients by angle of attack"
          >
            {[low, (low + high) / 2, high].map((v) => (
              <g key={v}>
                <path
                  d={`M46 ${y(v)}H384`}
                  stroke="currentColor"
                  opacity=".18"
                />
                <text x="40" y={y(v) + 4} textAnchor="end">
                  {label(v)}
                </text>
              </g>
            ))}
            {[-8, -4, 0, 4, 8, 12, 16, 18].map((v) => (
              <text key={v} x={x(v)} y="122" textAnchor="middle">
                {v}°
              </text>
            ))}
            <path
              d={`M${x(alpha)} 10V106`}
              stroke="currentColor"
              opacity=".45"
            />
            {series.map((s) => {
              const current = s.at(alpha)
              const path = s.values
                .map((v, i) =>
                  v
                    ? `${s.values[i - 1] ? 'L' : 'M'}${x(i - 8)} ${y(v[field])}`
                    : ''
                )
                .join(' ')
              return (
                <g key={s.name}>
                  <path
                    d={path}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2"
                    strokeDasharray={s.name === 'Tip' ? '5 3' : undefined}
                  />
                  {current && (
                    <circle
                      cx={x(alpha)}
                      cy={y(current[field])}
                      r="4"
                      fill={s.color}
                    />
                  )}
                </g>
              )
            })}
          </svg>
          <label className="flex gap-2 items-center">
            <span className="whitespace-nowrap">Angle {alpha}°</span>
            <input
              aria-label="Section angle of attack"
              type="range"
              min="-8"
              max="18"
              step="1"
              value={alpha}
              onChange={(event) => setAlpha(+event.target.value)}
            />
          </label>
        </div>
        <div className={styles.stats}>
          {series.map((s) => {
            const current = s.at(alpha)
            return (
              <section key={s.name}>
                <strong>
                  <span style={{ color: s.color }}>●</span> {s.name} {s.code} ·
                  Re {Math.round(s.re / 1000)}k
                </strong>
                {current ? (
                  <p>
                    Cl {current.cl.toFixed(3)} · Cd {current.cd.toFixed(4)}
                    <br />
                    L/D {(current.cl / current.cd).toFixed(1)}
                  </p>
                ) : (
                  <p>Outside reliable data</p>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
