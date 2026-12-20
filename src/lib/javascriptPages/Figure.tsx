import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { ReadonlySignal } from '@preact/signals-core'
import { useEffect, useRef, useState } from 'react'
import type { Composition } from '@src/lib/javascriptPages/composition'
import type { Assembly } from '@src/lib/javascriptPages/model'
import { createPageViewport } from '@src/lib/javascriptPages/viewport'
import css from './Figure.module.css'

export function Figure({
  assembly,
  spec,
  preferences,
}: {
  assembly: Assembly
  spec: Composition
  preferences: ReadonlySignal<LocalRendererPreferences>
}) {
  const host = useRef<HTMLDivElement>(null)
  const viewport = useRef<ReturnType<typeof createPageViewport> | undefined>(
    undefined
  )
  const moving = spec.parts.some((p) => p.from || p.turn)
  const [progress, setProgress] = useState(moving ? 0.25 : 1)
  const [playing, setPlaying] = useState(false)
  const [section, setSection] = useState(!!spec.section)
  const [offset, setOffset] = useState(spec.section?.offset ?? 0)
  const [radius, setRadius] = useState(1)
  const [error, setError] = useState('')
  const [near, setNear] = useState(false)
  const position = useRef(progress)
  useEffect(() => {
    const node = host.current
    if (!node) return
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry.isIntersecting),
      { rootMargin: '150px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!near || !host.current) return
    const missing = spec.parts.find((p) => !assembly.parts.has(p.part))
    if (missing) {
      setError('Missing part: ' + missing.part)
      return
    }
    try {
      const view = createPageViewport(
        host.current,
        assembly,
        spec,
        preferences,
        (failure) => setError(failure.message)
      )
      viewport.current = view
      setRadius(view.radius)
      setError('')
      return () => {
        viewport.current = undefined
        view.dispose()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [assembly, spec, near, preferences])
  useEffect(() => {
    position.current = progress
    viewport.current?.update(progress, section, offset)
  }, [progress, section, offset, near, assembly, spec])
  useEffect(() => {
    if (!playing || !near) return
    const start = performance.now() - position.current * 1800
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1800)
      setProgress(t)
      if (t < 1) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, near])
  return (
    <figure className={css.figure}>
      <div
        className={css.stage}
        ref={host}
        onDoubleClick={() => viewport.current?.reset()}
        role="img"
        aria-label={
          '3D assembly of ' + spec.parts.map((p) => p.part).join(', ')
        }
      />
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <figcaption className={css.controls}>
          {moving && (
            <>
              <button
                onClick={() => {
                  if (progress >= 1) {
                    position.current = 0
                    setProgress(0)
                  }
                  setPlaying(!playing)
                }}
              >
                {playing ? 'Pause' : progress >= 1 ? 'Replay' : 'Play'}
              </button>
              <label>
                <span className="sr-only">Insertion</span>
                <input
                  type="range"
                  aria-label="Insertion"
                  min="0"
                  max="100"
                  value={Math.round(progress * 100)}
                  onChange={(e) => {
                    setPlaying(false)
                    setProgress(Number(e.target.value) / 100)
                  }}
                />
              </label>
            </>
          )}
          {spec.section && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={section}
                  onChange={(e) => setSection(e.target.checked)}
                />{' '}
                Section view
              </label>
              {section && (
                <input
                  type="range"
                  aria-label="Section plane offset"
                  min={spec.section.offset - radius}
                  max={spec.section.offset + radius}
                  step={radius / 160}
                  value={offset}
                  onChange={(e) => setOffset(Number(e.target.value))}
                />
              )}
            </>
          )}
        </figcaption>
      )}
    </figure>
  )
}
