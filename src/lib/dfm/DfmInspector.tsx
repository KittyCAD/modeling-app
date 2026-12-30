import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import {
  type Hole,
  type ReviewTarget,
  reviewModel,
} from '@src/lib/dfm/featureReport'
import { isArray, isRecord } from '@src/lib/utils'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import styles from './DfmInspector.module.css'

const measurement = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 6,
})

const diameter = (radius: number) => `Ø${measurement.format(radius * 2000)}`

function faceLabel(ids: readonly unknown[]) {
  return (ids.length === 1 ? 'Face ' : 'Faces ') + ids.join(', ')
}

function sectionLabel(section: unknown) {
  if (!isRecord(section)) {
    return 'Unknown section'
  }
  const { cylinder, cone, bottom } = section
  if (isRecord(bottom)) {
    if (isRecord(bottom.flat) && typeof bottom.flat.face_id === 'number') {
      return `Flat bottom · Face ${bottom.flat.face_id}`
    }
    if (isRecord(bottom.conical) && isArray(bottom.conical.face_ids)) {
      const { start_radius, point_angle, face_ids } = bottom.conical
      const dimensions =
        typeof start_radius === 'number' && typeof point_angle === 'number'
          ? ` · ${diameter(start_radius)} mm · ${measurement.format((point_angle * 180) / Math.PI)}°`
          : ''
      return `Conical bottom${dimensions} · ${faceLabel(face_ids)}`
    }
  }
  const wall = isRecord(cylinder) ? cylinder : cone
  if (
    !isRecord(wall) ||
    typeof wall.depth !== 'number' ||
    !isArray(wall.face_ids)
  ) {
    return 'See raw profile in JSON'
  }
  // Engine serializes lengths in meters. A cylinder can extend beyond its trimmed faces.
  const size =
    typeof wall.radius === 'number'
      ? diameter(wall.radius)
      : typeof wall.start_radius === 'number' &&
          typeof wall.end_radius === 'number'
        ? `${diameter(wall.start_radius)} → ${diameter(wall.end_radius)}`
        : undefined
  if (!size) {
    return 'See raw profile in JSON'
  }
  const depth = measurement.format(wall.depth * 1000)
  return `${size} mm · Reported depth ${depth} mm · ${faceLabel(wall.face_ids)}`
}

function HoleGroup({
  title,
  holes,
  color,
}: {
  title: string
  holes: Hole[]
  color: string
}) {
  if (!holes.length) {
    return null
  }
  return (
    <details open className={styles.group}>
      <summary>
        <span className={styles.swatch} style={{ backgroundColor: color }} />
        {title}
        <span className="ml-2 text-2 tabular-nums">{holes.length}</span>
      </summary>
      <ul className="m-0 list-none p-0">
        {holes.map(({ id, profile }) => (
          <li key={id} className="select-text border-t b-4 px-3 py-2">
            <div className="font-medium">Hole {id}</div>
            <div className="whitespace-pre-line text-xs text-2 leading-5 tabular-nums">
              {isArray(profile) && profile.map(sectionLabel).join('\n')}
            </div>
          </li>
        ))}
      </ul>
    </details>
  )
}

type Review = {
  target: ReviewTarget
  result?: Awaited<ReturnType<typeof reviewModel>>
}

export function DfmInspector({
  context,
}: {
  context: ReadonlySignal<ReviewTarget>
}) {
  useSignals()
  const target = context.value
  const [review, setReview] = useState<Review>()
  const current = review?.target === target ? review : undefined
  const result = current?.result
  const count =
    result && !(result instanceof Error)
      ? result.blind.length + result.through.length
      : 0
  const busy = !!current && !result

  useEffect(() => {
    if (!busy || typeof target === 'string') {
      return
    }
    let disposed = false
    const active = () => !disposed && context.peek() === target
    void reviewModel(async (command) =>
      active() ? target(command) : new Error('Review cancelled.')
    )
      .catch((error: unknown) =>
        error instanceof Error
          ? error
          : new Error('Unable to review this model.')
      )
      .then((result) => {
        if (active()) {
          setReview({ target, result })
        }
      })
    return () => {
      disposed = true
    }
  }, [busy, target, context])

  async function copy(json: string) {
    try {
      await navigator.clipboard.writeText(json)
      toast.success('Feature report copied.')
    } catch {
      toast.error('Select and copy the report below.')
    }
  }

  return (
    <section
      className={`${styles.inspector} h-full w-full overflow-auto text-sm space-y-3`}
    >
      <ActionButton
        Element="button"
        type="button"
        variant="accent"
        size="md"
        disabled={typeof target === 'string' || busy}
        onClick={() => setReview({ target })}
      >
        {busy ? 'Reviewing...' : 'Review Model'}
      </ActionButton>
      {typeof target === 'string' ? (
        <p>{target}</p>
      ) : result instanceof Error ? (
        <p role="alert">{result.message}</p>
      ) : result ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="m-0 text-sm font-semibold">Recognized features</h3>
            <span className="text-xs text-2">
              {count} {count === 1 ? 'hole' : 'holes'}
            </span>
          </div>
          {count === 0 && <p>No holes recognized.</p>}
          <HoleGroup title="Blind holes" color="#56B4E9" holes={result.blind} />
          <HoleGroup
            title="Through holes"
            color="#0072B2"
            holes={result.through}
          />
          <p className="select-text break-all font-mono text-xs text-2">
            Solid {result.id}
          </p>
          <details className="space-y-2">
            <summary className="cursor-pointer font-medium">
              Feature report JSON
            </summary>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void copy(result.json)}
            >
              Copy JSON
            </ActionButton>
            <pre className="select-text whitespace-pre-wrap break-all rounded-md bg-2 p-2 text-xs">
              {result.json}
            </pre>
          </details>
        </>
      ) : null}
    </section>
  )
}
