import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel, SolidSource } from '@src/lib/kcl/scene/solidMeshes'
import { useSolidModel } from '@src/lib/kcl/scene/useSolidModel'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Animation } from '@src/lib/workInstructions/Animation'
import { clearanceChecks } from '@src/lib/workInstructions/clearance'
import { guide } from '@src/lib/workInstructions/guide'
import {
  boltedFixture,
  boltedPlan,
  isBolted,
} from '@src/lib/workInstructions/operations/bolted'
import { repairGroups } from '@src/lib/workInstructions/operations/motion'
import { Preview } from '@src/lib/workInstructions/Preview'
import {
  approaches,
  dimension,
  download,
  draft,
  duration,
  fileBase,
  inspection,
  type Plan,
  readPlan,
  review,
  type Step,
  savePlan,
} from '@src/lib/workInstructions/sequence'
import { valveFixture, valvePlan } from '@src/lib/workInstructions/valve'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import '@src/lib/workInstructions/work.css'

const Operation = lazy(
  () => import('@src/lib/workInstructions/operations/Operation')
)
const Walkthrough = lazy(
  () => import('@src/lib/workInstructions/walkthrough/Walkthrough')
)

type Owner = {
  source?: SolidSource
  opening?: OpenProjectSession
  drafts?: Drafts
}
type Drafts = Map<string, Plan>

export default function Area({ source, opening, drafts }: Owner) {
  const [local] = useState<Drafts>(() => new Map())
  const cache = drafts ?? local
  const [example, setExample] = useState(false)
  const [bolted, setBolted] = useState(!opening)
  function showBolted() {
    setBolted(true)
    setExample(true)
  }
  const showExample = !opening || example
  const sample = useMemo(
    () =>
      showExample ? (bolted ? boltedFixture() : valveFixture()) : undefined,
    [showExample, bolted]
  )
  const { model, progress, error, retry } = useSolidModel(source)
  const active = sample ?? model
  if (!active) {
    return (
      <div className="wi-root">
        <div className="wi-empty" aria-live="polite">
          <CustomIcon
            aria-hidden="true"
            name="clipboardCheckmark"
            className="h-8 w-8"
          />
          <h2>{progress || 'Work instructions'}</h2>
          <p>
            {error ||
              (!progress
                ? 'Waiting for a ready model. Open a KCL file in Modeling and resolve any execution errors. The sequence will appear here.'
                : 'Reading the assembly from the active model.')}
          </p>
          {error && (
            <button type="button" onClick={retry}>
              Try again
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setBolted(false)
              setExample(true)
            }}
          >
            View ball valve example
          </button>
          <button type="button" onClick={showBolted}>
            Bolted valve
          </button>
        </div>
      </div>
    )
  }
  return (
    <Planner
      key={sample ? sample.file : source?.document}
      alternate={
        showExample && bolted
          ? () => {
              setBolted(false)
              setExample(true)
            }
          : showBolted
      }
      toggleExample={
        opening
          ? () => {
              setBolted(false)
              setExample(!example)
            }
          : undefined
      }
      model={active}
      example={!!sample}
      cache={sample ? local : cache}
      documentKey={sample?.file ?? source?.document ?? 'active'}
    />
  )
}

function Planner({
  model,
  cache,
  documentKey,
  example,
  toggleExample,
  alternate,
}: {
  alternate: () => void
  toggleExample?: () => void
  model: SolidModel
  cache: Drafts
  documentKey: string
  example: boolean
}) {
  const [check] = useState(clearanceChecks)
  const [initial] = useState(() => draft(model, cache.get(documentKey)))
  const [plan, setPlan] = useState(() =>
    cache.has(documentKey) ? initial.plan : boltedPlan(valvePlan(initial.plan))
  )
  const [operation, showOperation] = useState<number | undefined>(() =>
    isBolted(plan) ? plan.steps.length - 1 : undefined
  )
  const [walkthrough, openWalkthrough] = useState(false)
  const [animating, setAnimating] = useState(example)
  const [index, setIndex] = useState(0)
  const [operator, setOperator] = useState(false)
  const [done, setDone] = useState<number[]>([])
  const [confirm, setConfirm] = useState(false)
  const [status, setStatus] = useState<string>()
  const [notice, setNotice] = useState(() =>
    initial.changed.length + initial.removed.length
      ? [
          'Design changed.',
          initial.changed.length &&
            `Review ${initial.changed.slice(0, 4).join(', ')}${initial.changed.length > 4 ? ` and ${initial.changed.length - 4} more` : ''}.`,
          initial.removed.length &&
            `${initial.removed.length} ${initial.removed.length === 1 ? 'part' : 'parts'} removed.`,
        ]
          .filter(Boolean)
          .join(' ')
      : ''
  )
  const [printing, setPrinting] = useState<number>()
  const [partsList, setPartsList] = useState(false)
  const controller = useRef<AbortController | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const revealStep = useCallback((button: HTMLButtonElement | null) => {
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  const { steps } = plan
  const step = steps[index]
  const part = model.parts.find((p) => p.key === step.part)
  const warnings = useMemo(
    () => (operation === undefined ? review(plan, model, check) : []),
    [plan, model, check, operation]
  )
  const complete = done.length === steps.length
  const time = steps.reduce((total, s) => total + s.seconds, 0)
  const timed = steps.filter((s) => s.seconds > 0).length
  const name = `${fileBase(plan.title)}-${fileBase(plan.revision)}`
  const generating = printing !== undefined

  useEffect(() => {
    cache.set(documentKey, plan)
  }, [plan, documentKey, cache])
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    setConfirm(false)
  }, [])

  function revise(next: Plan) {
    if (generating) {
      controller.current?.abort()
      setPrinting(undefined)
    }

    setPlan(repairGroups(next))
    setDone([])
    setConfirm(false)
    setStatus(undefined)
  }
  function edit(update: Partial<Step>) {
    revise({
      ...plan,
      steps: steps.map((s, i) => (i === index ? { ...s, ...update } : s)),
    })
  }
  function move(delta: number) {
    const to = index + delta
    if (to < 0 || to >= steps.length) {
      return
    }
    const reordered = steps.slice()
    reordered.splice(to, 0, ...reordered.splice(index, 1))
    revise({ ...plan, steps: reordered })
    setIndex(to)
  }
  function addCheck() {
    if (!part || steps.length >= 256) {
      return
    }
    const joined = steps.slice()
    joined.splice(index + 1, 0, inspection(part))
    revise({ ...plan, steps: joined })
    setIndex(index + 1)
  }
  function removeCheck() {
    if (step.kind !== 'inspect') {
      return
    }
    revise({ ...plan, steps: steps.filter((_, i) => i !== index) })
    setIndex(Math.max(0, index - 1))
  }
  function select(key: string) {
    const i = steps.findIndex((s) => s.part === key && s.kind === 'place')
    if (i >= 0) {
      setIndex(i)
    }
    setPartsList(false)
  }
  async function open(file: File) {
    const op = new AbortController()
    controller.current?.abort()
    controller.current = op
    try {
      if (file.size > 2_000_000) {
        setStatus('Choose a work plan smaller than 2 MB.')
        return
      }
      const result = readPlan(await file.text(), model)
      if (op.signal.aborted) {
        return
      }
      if (result instanceof Error) {
        setStatus(result.message)
        return
      }
      const next = draft(model, result)
      revise(next.plan)
      setNotice(
        next.changed.length
          ? 'Geometry changed since this plan was saved. Check the affected steps for ' +
              next.changed.join(', ') +
              '.'
          : ''
      )
      setIndex(0)
      setPartsList(false)
      setStatus('Plan opened')
    } catch {
      if (!op.signal.aborted) {
        setStatus('Could not open the work plan.')
      }
    }
  }
  async function exportGuide() {
    const op = new AbortController()
    controller.current?.abort()
    controller.current = op
    setPrinting(0)
    setStatus(undefined)
    try {
      const result = await guide(model, plan, warnings, op.signal, (n) => {
        if (!op.signal.aborted) {
          setPrinting(n)
        }
      })
      if (!op.signal.aborted) {
        download(`${name}-guide.html`, result)
        setStatus('Guide saved. Open it to print or save a PDF.')
      }
    } catch {
      if (!op.signal.aborted) {
        setStatus(
          'Could not draw the guide. Save the plan and retry with WebGL 2 enabled.'
        )
      }
    } finally {
      if (!op.signal.aborted) {
        setPrinting(undefined)
      }
    }
  }
  function markDone() {
    if (
      !confirm ||
      !step.check.trim() ||
      !step.title.trim() ||
      !step.instruction.trim()
    ) {
      return
    }
    const next = done.includes(index) ? done : [...done, index]
    setDone(next)
    setConfirm(false)
    const todo = steps.findIndex((_, n) => !next.includes(n))
    if (todo !== -1) {
      setIndex(todo)
    }
  }
  function toggleOperator() {
    setAnimating(false)
    setPartsList(false)
    setOperator(!operator)
    setIndex(
      operator
        ? index
        : Math.max(
            0,
            steps.findIndex((_, i) => !done.includes(i))
          )
    )
    setStatus(undefined)
  }
  if (!part) {
    return null
  }
  if (operation !== undefined) {
    return (
      <Suspense fallback={<div className="wi-empty">Preparing operation…</div>}>
        <Operation
          model={model}
          plan={plan}
          initial={operation}
          change={revise}
          notice={notice}
          source={example && isBolted(plan)}
          alternate={example ? alternate : undefined}
          back={example ? toggleExample : undefined}
          close={(i) => {
            setIndex(i)
            setAnimating(false)
            setPartsList(false)
            showOperation(undefined)
          }}
        />
      </Suspense>
    )
  }
  if (walkthrough) {
    return (
      <Suspense
        fallback={<div className="wi-empty">Preparing walkthrough…</div>}
      >
        <Walkthrough
          startDocked={!!toggleExample}
          model={model}
          plan={plan}
          notes={warnings}
          change={(i, patch) =>
            revise({
              ...plan,
              steps: steps.map((op, n) => (n === i ? { ...op, ...patch } : op)),
            })
          }
          exit={(i, run) => {
            setIndex(i)
            setConfirm(false)
            setOperator(run)
            setPartsList(false)
            if (run) {
              setAnimating(false)
            }
            openWalkthrough(false)
          }}
        />
      </Suspense>
    )
  }
  return (
    <>
      <AreaMenu persistent>
        <div className="wi-menu">
          {!operator && (
            <button
              type="button"
              disabled={generating}
              aria-pressed={animating}
              onClick={() => {
                setAnimating(!animating)
                setStatus(undefined)
              }}
            >
              {animating ? 'Edit plan' : 'Animation'}
            </button>
          )}
          {!operator && (
            <button
              type="button"
              disabled={generating}
              onClick={() => openWalkthrough(true)}
            >
              Walkthrough
            </button>
          )}
          {!operator && (
            <button
              type="button"
              disabled={generating}
              onClick={() => showOperation(index)}
            >
              Operation
            </button>
          )}
          {!animating && (
            <button
              type="button"
              aria-pressed={partsList}
              onClick={() => setPartsList(!partsList)}
              disabled={operator}
            >
              <CustomIcon aria-hidden="true" name="box" />
              {model.parts.length} {model.parts.length === 1 ? 'part' : 'parts'}
            </button>
          )}
          <button
            type="button"
            className="wi-primary"
            aria-label={operator ? 'Edit plan' : 'Operator view'}
            onClick={toggleOperator}
            disabled={generating}
          >
            <CustomIcon
              aria-hidden="true"
              name={operator ? 'clipboard' : 'play'}
            />
            {operator ? 'Edit plan' : 'Operator view'}
          </button>
        </div>
      </AreaMenu>
      <section className="wi-root" aria-label="Assembly plan">
        <div className="wi-header">
          <div className="wi-id">
            <span className="wi-tag">
              {example ? 'Example' : operator ? 'Operator' : 'Draft'}
            </span>
            {animating ? (
              <strong>
                {plan.title} · {model.parts.length} parts
              </strong>
            ) : operator ? (
              <strong>
                {plan.title} · Rev {plan.revision}
              </strong>
            ) : (
              <>
                <input
                  aria-label="Plan title"
                  value={plan.title}
                  maxLength={160}
                  onChange={(e) => revise({ ...plan, title: e.target.value })}
                />
                <label>
                  Rev{' '}
                  <input
                    aria-label="Revision"
                    className="wi-rev"
                    value={plan.revision}
                    maxLength={40}
                    onChange={(e) =>
                      revise({ ...plan, revision: e.target.value })
                    }
                  />
                </label>
              </>
            )}
          </div>
          {!operator && (
            <button type="button" disabled={generating} onClick={alternate}>
              {example && isBolted(plan) ? 'Blueprint valve' : 'Bolted valve'}
            </button>
          )}
          {toggleExample && !operator && (
            <button
              type="button"
              className="wi-sample"
              disabled={generating}
              onClick={toggleExample}
            >
              {example ? 'Back to design' : 'Ball valve example'}
            </button>
          )}
          {!animating && (
            <span>
              {operator
                ? `${done.length} / ${steps.length} checked`
                : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}
              {timed > 0 &&
                ' · ' +
                  duration(time) +
                  (timed < steps.length
                    ? ` estimated for ${timed} ${timed === 1 ? 'step' : 'steps'}`
                    : '')}
            </span>
          )}
        </div>
        {notice && (
          <div className="wi-warn" aria-live="polite">
            {notice}
            <button type="button" onClick={() => setNotice('')}>
              Dismiss
            </button>
          </div>
        )}
        {animating ? (
          <Animation
            model={model}
            plan={plan}
            example={example}
            onSelect={(key) => {
              select(key)
              setAnimating(false)
            }}
            edit={(key, update) =>
              revise({
                ...plan,
                steps: steps.map((s) =>
                  s.part === key && s.kind === 'place' ? { ...s, ...update } : s
                ),
              })
            }
          />
        ) : (
          <>
            <div className="wi-layout">
              <aside aria-label="Sequence">
                <div className="wi-caption">
                  {partsList ? 'Parts list' : 'Sequence'}
                  <small>{model.file}</small>
                </div>
                <div className="wi-step-list">
                  {partsList
                    ? model.parts.map((p) => (
                        <button
                          type="button"
                          key={p.key}
                          className="wi-step"
                          onClick={() => select(p.key)}
                          aria-current={p === part}
                        >
                          <CustomIcon aria-hidden="true" name="box" />
                          <span>
                            {p.label}
                            <small>{dimension(p)}</small>
                          </span>
                        </button>
                      ))
                    : steps.map((s, i) => (
                        <button
                          type="button"
                          key={
                            s.kind === 'place'
                              ? s.part
                              : s.part +
                                '/check/' +
                                steps
                                  .slice(0, i)
                                  .filter(
                                    (check) =>
                                      check.part === s.part &&
                                      check.kind === 'inspect'
                                  ).length
                          }
                          className="wi-step"
                          ref={index === i ? revealStep : undefined}
                          title={s.title}
                          aria-current={index === i ? 'step' : undefined}
                          onClick={() => setIndex(i)}
                        >
                          <b className={done.includes(i) ? 'wi-done' : ''}>
                            {done.includes(i)
                              ? '✓'
                              : String(i + 1).padStart(2, '0')}
                          </b>
                          <span>
                            {s.title || 'Untitled step'}
                            <small>
                              {s.kind === 'place' ? 'Place' : 'Inspect'}
                              {s.seconds ? ` · ${duration(s.seconds)}` : ''}
                              {warnings[i].length ? ' · Review' : ''}
                            </small>
                          </span>
                        </button>
                      ))}
                </div>
                {!operator && (
                  <div className="wi-reorder">
                    <button
                      type="button"
                      disabled={index === 0}
                      title="Move up"
                      aria-label="Move step up"
                      onClick={() => move(-1)}
                    >
                      <CustomIcon aria-hidden="true" name="arrowUp" />
                    </button>
                    <button
                      type="button"
                      disabled={index === steps.length - 1}
                      title="Move down"
                      aria-label="Move step down"
                      onClick={() => move(1)}
                    >
                      <CustomIcon aria-hidden="true" name="arrowDown" />
                    </button>
                    <button
                      type="button"
                      onClick={addCheck}
                      disabled={steps.length >= 256}
                      aria-label="Add inspection"
                      title="Add inspection"
                    >
                      <CustomIcon aria-hidden="true" name="clipboardPlus" />
                      Check
                    </button>
                  </div>
                )}
              </aside>
              <main className="wi-main">
                <Preview
                  model={model}
                  index={index}
                  steps={steps}
                  onSelect={select}
                  run={operator}
                />
                <div className="wi-card">
                  <div className="wi-caption">
                    <span>
                      Step {index + 1} of {steps.length} ·{' '}
                      {step.kind === 'place' ? 'Position' : 'Inspect'}
                    </span>
                    <span title={part.label}>{dimension(part)}</span>
                  </div>
                  {operator ? (
                    <div className="wi-run">
                      <h2>{step.title}</h2>
                      <p>{step.instruction}</p>
                      {step.tool && (
                        <p>
                          <b>Tooling</b> · {step.tool}
                        </p>
                      )}
                      {warnings[index].map((t) => (
                        <p className="wi-warn" key={t}>
                          {t}
                        </p>
                      ))}
                      {complete ? (
                        <div aria-live="polite" className="wi-complete">
                          All {steps.length} checks complete{' '}
                          <button
                            type="button"
                            onClick={() => {
                              setDone([])
                              setIndex(0)
                              setConfirm(false)
                            }}
                          >
                            Reset run
                          </button>
                        </div>
                      ) : (
                        <>
                          <label className="wi-check">
                            <input
                              type="checkbox"
                              checked={done.includes(index) || confirm}
                              disabled={
                                done.includes(index) || !step.check.trim()
                              }
                              onChange={(e) => setConfirm(e.target.checked)}
                            />
                            {step.check || 'Add a check in Edit plan.'}
                          </label>
                          <button
                            type="button"
                            className="wi-primary"
                            onClick={markDone}
                            disabled={
                              !confirm ||
                              !step.check.trim() ||
                              !step.title.trim() ||
                              !step.instruction.trim()
                            }
                          >
                            Complete step
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <fieldset disabled={generating}>
                      <div className="wi-row">
                        <input
                          aria-label="Step title"
                          className="wi-title"
                          value={step.title}
                          maxLength={160}
                          onChange={(e) => edit({ title: e.target.value })}
                        />
                        {step.kind === 'place' ? (
                          <label>
                            From{' '}
                            <select
                              aria-label="Approach"
                              value={step.from}
                              onChange={(e) =>
                                edit({ from: e.target.value as Step['from'] })
                              }
                            >
                              {approaches.map((d) => (
                                <option key={d}>{d}</option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <button
                            type="button"
                            title="Remove inspection"
                            aria-label="Remove inspection"
                            onClick={removeCheck}
                          >
                            <CustomIcon aria-hidden="true" name="trash" />
                          </button>
                        )}
                      </div>
                      <textarea
                        aria-label="Step instruction"
                        rows={2}
                        value={step.instruction}
                        maxLength={2000}
                        onChange={(e) => edit({ instruction: e.target.value })}
                      />
                      <div className="wi-controls">
                        <label>
                          Tools &amp; materials
                          <input
                            placeholder="Add tooling"
                            type="text"
                            value={step.tool}
                            maxLength={160}
                            onChange={(e) => edit({ tool: e.target.value })}
                          />
                        </label>
                        <label>
                          Time (s)
                          <input
                            type="number"
                            min="0"
                            max="86400"
                            value={step.seconds || ''}
                            placeholder="—"
                            onChange={(e) =>
                              edit({
                                seconds: Math.max(
                                  0,
                                  Math.min(
                                    86400,
                                    Math.round(Number(e.target.value) || 0)
                                  )
                                ),
                              })
                            }
                          />
                        </label>
                        <label>
                          Acceptance check
                          <input
                            type="text"
                            value={step.check}
                            maxLength={2000}
                            placeholder="Check before continuing"
                            onChange={(e) => edit({ check: e.target.value })}
                          />
                        </label>
                      </div>
                      {warnings[index].map((t) => (
                        <p key={t} className="wi-warn">
                          {t}
                        </p>
                      ))}
                    </fieldset>
                  )}
                </div>
              </main>
            </div>
            <footer>
              <div className="wi-actions">
                <button
                  type="button"
                  aria-label="Previous step"
                  disabled={index === 0}
                  onClick={() => setIndex(index - 1)}
                >
                  <CustomIcon aria-hidden="true" name="arrowLeft" />
                </button>
                <button
                  type="button"
                  aria-label="Next step"
                  disabled={index === steps.length - 1}
                  onClick={() => setIndex(index + 1)}
                >
                  <CustomIcon aria-hidden="true" name="arrowRight" />
                </button>
              </div>
              {operator ? (
                <span>
                  Review the sequence and safety requirements before use.
                </span>
              ) : (
                <>
                  <input
                    ref={input}
                    hidden
                    type="file"
                    accept=".json"
                    aria-label="Work plan file"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) {
                        void open(file)
                      }
                    }}
                  />
                  <div className="wi-actions">
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => input.current?.click()}
                    >
                      Open plan
                    </button>
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => savePlan(plan)}
                    >
                      Save plan
                    </button>
                    {generating ? (
                      <button
                        type="button"
                        onClick={() => {
                          controller.current?.abort()
                          setPrinting(undefined)
                        }}
                      >
                        Cancel {printing}/{steps.length}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="wi-primary"
                        aria-label="Export guide"
                        title="Download an illustrated HTML guide for printing or saving as PDF"
                        onClick={() => void exportGuide()}
                      >
                        <CustomIcon aria-hidden="true" name="download" />
                        Export guide
                      </button>
                    )}
                  </div>
                </>
              )}
            </footer>
          </>
        )}
        {status && (
          <div aria-live="polite" className="wi-notice">
            {status}
            <button type="button" onClick={() => setStatus(undefined)}>
              Dismiss
            </button>
          </div>
        )}
      </section>
    </>
  )
}
