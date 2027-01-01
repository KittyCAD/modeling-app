import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { boltedKcl } from '@src/lib/workInstructions/operations/bolted'
import { Details } from '@src/lib/workInstructions/operations/Details'
import { exportMotion } from '@src/lib/workInstructions/operations/export'
import { operations } from '@src/lib/workInstructions/operations/motion'
import { Player } from '@src/lib/workInstructions/operations/Player'
import {
  originalView,
  prepare,
} from '@src/lib/workInstructions/operations/scene'
import {
  download,
  fileBase,
  type Plan,
  savePlan,
} from '@src/lib/workInstructions/sequence'
import { useStudioDark } from '@src/lib/workInstructions/walkthrough/theme'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import '@src/lib/workInstructions/operations/operation.css'

export default function Operation({
  model,
  plan,
  initial,
  change,
  close,
  source,
  back,
  alternate,
  notice,
}: {
  model: SolidModel
  plan: Plan
  initial: number
  change: (next: Plan) => void
  close: (index: number) => void
  source: boolean
  back?: () => void
  alternate?: () => void
  notice: string
}) {
  const dark = useStudioDark()
  const groups = useMemo(() => operations(plan.steps), [plan.steps])
  // Keep selection on the group leader even when the selected child is
  // released by reducing the number of parts that move together.
  const [at, select] = useState(
    () => groups.find((g) => g.members.length + g.index > initial)?.index ?? 0
  )
  const current = Math.max(
    0,
    groups.findIndex((g) => at >= g.index && at < g.index + g.members.length)
  )
  const op = groups[current]
  const setup = useMemo(() => prepare(model, plan, op), [model, plan, op])
  const [view, changeView] = useState(originalView)
  const [progress, save] = useState<number>()
  const [error, fail] = useState('')
  const abort = useRef<AbortController | undefined>(undefined)
  const exporting = progress !== undefined
  const reveal = useCallback((el: HTMLButtonElement | null) => {
    el?.scrollIntoView({ block: 'nearest' })
  }, [])
  useEffect(() => () => abort.current?.abort(), [])
  function choose(index: number) {
    const target = groups[index]
    if (!target || exporting) {
      return
    }
    select(target.index)
    changeView(originalView)
    fail('')
  }
  async function record(type: 'gif' | 'mp4') {
    const job = new AbortController()
    abort.current = job
    save(0)
    fail('')
    try {
      const result = await exportMotion(
        model,
        setup,
        view,
        dark,
        type,
        job.signal,
        save
      )
      if (!job.signal.aborted) {
        if (result instanceof Error) {
          fail(result.message)
        } else if (result) {
          download(`${fileBase(plan.title)}-op-${current + 1}.${type}`, result)
        }
      }
    } catch {
      if (!job.signal.aborted) {
        fail(
          'Could not record this operation. Verify that WebGL is available and try again.'
        )
      }
    } finally {
      if (!job.signal.aborted) {
        save(undefined)
      }
    }
  }
  const pad = (n: number) => String(n + 1).padStart(2, '0')
  return (
    <>
      <AreaMenu persistent>
        <div className="wi-menu">
          <button
            type="button"
            onClick={() => close(op.index)}
            disabled={exporting}
          >
            <CustomIcon name="arrowLeft" aria-hidden="true" />
            Edit plan
          </button>
          {back && (
            <button type="button" disabled={exporting} onClick={back}>
              Back to design
            </button>
          )}
          <button type="button" onClick={() => savePlan(plan)}>
            Save plan
          </button>
        </div>
      </AreaMenu>
      <section className="wi-root wo-root" aria-label="Assembly operation">
        <div className="wi-header">
          <div className="wi-id">
            <span className="wi-tag">{source ? 'Example' : 'Operation'}</span>
            <strong>{plan.title}</strong>
            <small>{model.parts.length} parts</small>
          </div>
          {alternate && (
            <button type="button" disabled={exporting} onClick={alternate}>
              {source ? 'Blueprint valve' : 'Bolted valve'}
            </button>
          )}
          {source && (
            <button
              type="button"
              onClick={() =>
                download(
                  'bolted-ball-valve.kcl',
                  new Blob([boltedKcl()], { type: 'text/plain' })
                )
              }
            >
              Save KCL
            </button>
          )}
          {exporting ? (
            <button
              type="button"
              onClick={() => {
                abort.current?.abort()
                save(undefined)
              }}
            >
              Cancel export <span className="wo-progress">{progress}%</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                title="Download just this operation as a looping GIF"
                onClick={() => void record('gif')}
              >
                Export GIF
              </button>
              <button
                type="button"
                className="wi-primary"
                title="Download just this operation as an MP4"
                onClick={() => void record('mp4')}
              >
                Export MP4
              </button>
            </>
          )}
        </div>
        {(error || notice) && (
          <output className="wo-warning">{error || notice}</output>
        )}
        <div className="wo-layout">
          <div className="wo-list">
            <div className="wo-row">
              <strong>Sequence</strong>
              <small>{groups.length} steps</small>
            </div>
            <nav aria-label="Assembly operations">
              {groups.map(({ step, index, members }, i) => (
                <button
                  type="button"
                  key={index}
                  ref={i === current ? reveal : undefined}
                  disabled={exporting}
                  aria-current={i === current ? 'step' : undefined}
                  onClick={() => choose(i)}
                >
                  <span>{pad(i)}</span>
                  <span>{step.title || 'Untitled operation'}</span>
                  {members.length > 1 && <small>×{members.length}</small>}
                </button>
              ))}
            </nav>
          </div>
          <div className="wo-center">
            <div className="wo-current">
              <button
                type="button"
                aria-label="Previous operation"
                disabled={!current || exporting}
                onClick={() => choose(current - 1)}
              >
                <CustomIcon name="arrowLeft" aria-hidden="true" />
              </button>
              <small>
                Step {pad(current)} / {groups.length}
              </small>
              <strong>{op.step.title || 'Untitled operation'}</strong>
              <button
                type="button"
                aria-label="Next operation"
                disabled={current === groups.length - 1 || exporting}
                onClick={() => choose(current + 1)}
              >
                <CustomIcon name="arrowRight" aria-hidden="true" />
              </button>
            </div>
            <Player
              model={model}
              setup={setup}
              dark={dark}
              view={view}
              changeView={changeView}
              disabled={exporting}
            />
          </div>
          <Details
            key={op.index}
            setup={setup}
            model={model}
            plan={plan}
            change={change}
            disabled={exporting}
          />
        </div>
      </section>
    </>
  )
}
