import { type Aircraft, profile, wing } from '@src/lib/aircraft/design'
import styles from './Aircraft.module.css'

export function SectionDrawing({
  d,
  frame = false,
}: {
  d: Aircraft
  frame?: boolean
}) {
  const shape = wing(d)
  const [x, z] = shape.center(0)
  return (
    <svg
      viewBox="-4 -48 308 88"
      className={styles.profile}
      role="img"
      aria-label={`Airfoil overlay, root NACA ${d.root}, tip NACA ${d.tip}`}
    >
      <path
        d="M0 0H300"
        stroke="currentColor"
        opacity=".3"
        strokeDasharray="3 4"
      />
      {[d.root, d.tip].map((code, i) => (
        <polygon
          key={i ? 'tip' : 'root'}
          points={profile(code)
            .map(([a, b]) => `${300 * a},${-300 * b}`)
            .join(' ')}
          stroke={i ? '#e98a39' : '#3887ea'}
          strokeWidth={i ? 1.4 : 1.75}
          strokeDasharray={i ? '4 2' : undefined}
          fill={i ? 'none' : '#3887ea'}
          fillOpacity=".1"
        />
      ))}
      {frame && (
        <circle
          cx={(x * 300) / d.chord}
          cy={(-z * 300) / d.chord}
          r={(150 * d.spar) / d.chord}
          fill="none"
          stroke="currentColor"
        />
      )}
    </svg>
  )
}
