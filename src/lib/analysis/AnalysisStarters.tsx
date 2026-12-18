import { useId } from 'react'
import styles from './Analysis.module.css'

export function EmptyAnalysis() {
  return (
    <div className={styles.area}>
      <div className={styles.empty}>
        <Beam />
        <div className="max-w-64">
          <h2 className="mt-0 mb-1 text-base font-semibold text-default">
            What do you want to test?
          </h2>
          <p>Open a KCL or STEP model to run an analysis.</p>
        </div>
      </div>
    </div>
  )
}

const starters = [
  {
    label: 'Bending',
    title: 'How far will it bend?',
    inputs: 'Material, load and supports',
    prompt:
      'How far will this part bend under a static load? Show the maximum displacement and where stress peaks.',
    Diagram: Beam,
  },
  {
    label: 'Pressure drop',
    title: 'What’s the pressure drop?',
    inputs: 'Fluid, inlet and outlet',
    prompt:
      'What’s the pressure drop through this passage? Compare the mean inlet and outlet pressures and show the flow speed.',
    Diagram: Duct,
  },
  {
    label: 'Drag',
    title: 'How much drag will it create?',
    inputs: 'Fluid, speed and direction',
    prompt:
      'How much drag will this part create? Show the drag force and the flow in its wake.',
    Diagram: Wake,
  },
]

export function AnalysisStarters({
  question,
  compact = false,
  onChoose,
}: {
  question: string
  compact?: boolean
  onChoose: (draft: string) => void
}) {
  // Replace only an intact starter. Keep any details the user has written.
  const selected = starters.find(({ prompt }) => question.startsWith(prompt))
  const details = selected
    ? question.slice(selected.prompt.length).replace(/^\n/, '')
    : question
  return (
    <div className={styles.starters} data-compact={compact || undefined}>
      {starters.map((starter) => (
        <button
          key={starter.label}
          type="button"
          className={styles.starter}
          aria-label={starter.title}
          title={starter.title + ' ' + starter.inputs}
          aria-pressed={selected === starter}
          onClick={() =>
            onChoose(
              selected === starter ? details : starter.prompt + '\n' + details
            )
          }
        >
          <starter.Diagram />
          <span className={styles.question}>
            {starter.title}
            <span className={styles.inputs}>{starter.inputs}</span>
          </span>
          <span className={styles.shortLabel}>{starter.label}</span>
        </button>
      ))}
    </div>
  )
}

// Illustrations only, never presented as results.
export function Beam() {
  const gradient = useId()
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 174 68"
      className="h-16 w-40 self-center"
    >
      <defs>
        <linearGradient id={gradient}>
          <stop stopColor="#406eff" />
          <stop offset=".33" stopColor="#259fc8" />
          <stop offset=".61" stopColor="#36c8a9" />
          <stop offset=".82" stopColor="#e9c451" />
          <stop offset="1" stopColor="#ef7547" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="currentColor" opacity=".45">
        <path d="M15 5v44m-7-36 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7" />
        <path d="M17 17H155v16H17" strokeDasharray="4 4" />
      </g>
      <path
        d="M16 17Q85 17 155 47v16Q85 33 16 33Z"
        fill={'url(#' + gradient + ')'}
      />
      <g stroke="#101c33" opacity=".44" fill="none">
        <path d="M16 25Q85 25 155 55" />
        {Array.from({ length: 17 }, (_, i) => (
          <path
            key={i}
            d={
              'M' +
              (16 + (139 * i) / 17) +
              ' ' +
              (17 + 30 * (i / 17) ** 2) +
              'v16'
            }
          />
        ))}
      </g>
      <path
        d="M150 5v30m-6-7 6 7 6-7"
        stroke="currentColor"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  )
}

function Duct() {
  const gradient = useId()
  return (
    <svg aria-hidden="true" viewBox="0 0 174 68" fill="none">
      <defs>
        <linearGradient id={gradient}>
          <stop stopColor="#ef7547" />
          <stop offset=".34" stopColor="#e9c451" />
          <stop offset=".54" stopColor="#36c8a9" />
          <stop offset="1" stopColor="#406eff" />
        </linearGradient>
      </defs>
      <path
        d="M22 9H50C83 9 83 21 112 21H151V47H112C83 47 83 59 50 59H22Z"
        fill={'url(#' + gradient + ')'}
      />
      <g stroke="#101c33" strokeWidth="2" opacity=".56">
        <path d="M22 20H50C83 20 83 27 112 27H151M22 34H151M22 48H50C83 48 83 41 112 41H151" />
        <path d="M48 27L55 34 48 41M124 27L131 34 124 41" />
      </g>
      <path
        d="M7 34H19M12 27L19 34 12 41M155 34H168M161 27L168 34 161 41"
        stroke="currentColor"
        strokeWidth="2.5"
      />
    </svg>
  )
}

function Wake() {
  const gradient = useId()
  return (
    <svg aria-hidden="true" viewBox="0 0 174 68" fill="none">
      <defs>
        <linearGradient id={gradient}>
          <stop stopColor="#406eff" />
          <stop offset=".38" stopColor="#36c8a9" />
          <stop offset="1" stopColor="#259fc8" />
        </linearGradient>
      </defs>
      <circle cx="64" cy="34" r="15" fill="currentColor" opacity=".65" />
      <g
        stroke={'url(#' + gradient + ')'}
        strokeWidth="3"
        strokeLinecap="round"
      >
        {[0, 1].map((side) => (
          <g
            key={side}
            transform={side ? 'translate(0 68) scale(1 -1)' : undefined}
          >
            <path d="M9 10C42 10 43 4 64 4S106 10 165 10" />
            <path d="M9 20C43 20 43 9 64 9S106 18 165 18" />
            <path d="M9 30C43 30 43 14 64 14S106 27 165 27" />
          </g>
        ))}
      </g>
      <path
        d="M84 26Q107 34 148 34Q107 34 84 42"
        stroke="#e9c451"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}
