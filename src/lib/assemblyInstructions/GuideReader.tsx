import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { ReadonlySignal } from '@preact/signals-core'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { attachSafeLinkHandler, renderSafeMarkdown } from '@src/lib/markdown'
import type { Guide, Composition } from '@src/lib/assemblyInstructions/guide'
import type { Assembly } from '@src/lib/assemblyInstructions/model'
import { createInstructionViewport } from '@src/lib/assemblyInstructions/viewport'
import css from './instructions.module.css'
export function InstructionPage({
  label,
  sidebar,
  contentKey,
  children,
}: {
  label: string
  sidebar?: ReactNode
  contentKey?: string
  children: ReactNode
}) {
  return (
    <section className={css.reader} aria-label={label}>
      {sidebar}
      <div className={css.page} key={contentKey}>
        <article>{children}</article>
      </div>
    </section>
  )
}

export function Prose({
  text,
  followLink,
}: {
  text: string
  followLink?: (href: string) => boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const markup = useMemo(() => ({ __html: renderSafeMarkdown(text) }), [text])
  useEffect(() => {
    if (root.current) return attachSafeLinkHandler(root.current, followLink)
  }, [followLink])
  return (
    <div ref={root} className={css.prose} dangerouslySetInnerHTML={markup} />
  )
}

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
  const viewport = useRef<
    ReturnType<typeof createInstructionViewport> | undefined
  >(undefined)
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
      const view = createInstructionViewport(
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

export function GuideReader({
  guide,
  assembly,
  preferences,
  initialStep,
  compactNavigation,
  openStep,
  followLink,
  author,
}: {
  guide: Guide
  preferences: ReadonlySignal<LocalRendererPreferences>
  assembly: Assembly
  initialStep?: string
  compactNavigation?: boolean
  openStep: (file: string) => void
  followLink?: (href: string) => boolean
  author?: { label: string; run: () => Promise<string> }
}) {
  const [status, setStatus] = useState('')
  const index = guide.steps.findIndex((step) => step.file === initialStep)
  const step = guide.steps[index]
  const overview = useMemo(
    () => ({ parts: [...assembly.parts.keys()].map((part) => ({ part })) }),
    [assembly]
  )
  return (
    <InstructionPage
      label="Assembly instructions"
      contentKey={initialStep}
      sidebar={
        !compactNavigation && (
          <aside className={css.sidebar}>
            <strong>{guide.title}</strong>
            <nav aria-label="Assembly steps">
              {guide.steps.map((s, i) => (
                <button
                  key={s.file}
                  aria-current={index === i ? 'step' : undefined}
                  onClick={() => openStep(s.file)}
                >
                  <span>{i + 1}</span>
                  {s.title}
                </button>
              ))}
            </nav>
          </aside>
        )
      }
    >
      {compactNavigation && (
        <label className={css.stepPicker}>
          <span aria-hidden="true">
            {step
              ? `Step ${index + 1} of ${guide.steps.length}`
              : 'Assembly steps'}{' '}
            ▾
          </span>
          <select
            aria-label="Assembly step"
            value={step?.file ?? ''}
            onChange={(e) => openStep(e.target.value)}
          >
            <option value="">Assembly overview</option>
            {guide.steps.map((s, i) => (
              <option key={s.file} value={s.file}>
                {i + 1}. {s.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {index <= 0 && guide.introduction && (
        <Prose text={guide.introduction} followLink={followLink} />
      )}
      {step ? (
        <div key={step.file}>
          {!compactNavigation && (
            <small>
              STEP {index + 1} OF {guide.steps.length}
            </small>
          )}
          <h1>{step.title}</h1>
          {step.blocks.map((block, i) =>
            'scene' in block ? (
              <Figure
                key={i + ':' + JSON.stringify(block.scene)}
                preferences={preferences}
                spec={block.scene}
                assembly={assembly}
              />
            ) : (
              <Prose key={i} text={block.text} followLink={followLink} />
            )
          )}
          <footer>
            <button
              disabled={index === 0}
              onClick={() => openStep(guide.steps[index - 1].file)}
            >
              Previous
            </button>
            <button
              disabled={index + 1 === guide.steps.length}
              onClick={() => openStep(guide.steps[index + 1].file)}
            >
              Next step
            </button>
          </footer>
        </div>
      ) : (
        <>
          <h1>Assembly overview</h1>
          <Figure
            assembly={assembly}
            spec={overview}
            preferences={preferences}
          />
          {!guide.steps.length && author && (
            <button
              onClick={() =>
                void author
                  .run()
                  .then(setStatus)
                  .catch((cause: unknown) =>
                    setStatus(
                      cause instanceof Error ? cause.message : String(cause)
                    )
                  )
              }
            >
              {author.label}
            </button>
          )}
          <output aria-live="polite">{status}</output>
        </>
      )}
    </InstructionPage>
  )
}
