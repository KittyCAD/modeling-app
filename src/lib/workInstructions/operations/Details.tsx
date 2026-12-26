import { CustomIcon } from '@src/components/CustomIcon'
import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { clearanceChecks } from '@src/lib/workInstructions/clearance'
import {
  groupEdit,
  groupSizeLimit,
  type MotionGroup,
} from '@src/lib/workInstructions/operations/motion'
import {
  operationWarnings,
  type Setup,
} from '@src/lib/workInstructions/operations/scene'
import {
  type Approach,
  approaches,
  type Plan,
  readable,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { useState } from 'react'

export function Details({
  setup,
  model,
  plan,
  change,
  disabled,
}: {
  setup: Setup
  model: SolidModel
  plan: Plan
  change: (p: Plan) => void
  disabled: boolean
}) {
  const { op, visible, travel } = setup
  const { step, index } = op
  const placing = step.kind === 'place'
  const [editing, edit] = useState(false)
  const candidates = model.parts.filter((part) => visible.has(part.key))
  const limit = groupSizeLimit(plan, op)
  const label = (k: string) =>
    readable(model.parts.find((p) => p.key === k)?.label ?? k)
  const [check] = useState(clearanceChecks)
  const messages = operationWarnings(model, setup, check)
  function write(update: Partial<Step>, group = false) {
    change({
      ...plan,
      steps: plan.steps.map((s, i) =>
        i === index || (group && i > index && i < index + op.members.length)
          ? { ...s, ...update }
          : s
      ),
    })
  }
  function configure(
    changes: Partial<Omit<MotionGroup, 'members'>> & { size?: number }
  ) {
    change(groupEdit(plan, op, changes))
  }
  return (
    <fieldset disabled={disabled} className="wo-details">
      <div className="wo-row">
        <strong>Instruction</strong>
        <button
          type="button"
          aria-pressed={editing}
          onClick={() => edit(!editing)}
        >
          {editing ? 'Done' : 'Edit motion'}
        </button>
      </div>
      {editing ? (
        <div className="wo-fields">
          <label>
            Operation title
            <input
              value={step.title}
              maxLength={160}
              onChange={(e) => write({ title: e.target.value })}
            />
          </label>
          <label>
            Instructions
            <textarea
              rows={4}
              value={step.instruction}
              maxLength={2000}
              onChange={(e) => write({ instruction: e.target.value })}
            />
          </label>
          {placing && (
            <>
              <label>
                Move together
                <select
                  aria-label="Move together"
                  value={op.members.length}
                  onChange={(e) => configure({ size: Number(e.target.value) })}
                >
                  {Array.from({ length: limit }, (_, i) => (
                    <option key={plan.steps[index + i].part} value={i + 1}>
                      {i ? `${i + 1} parts` : 'This part only'}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                Includes consecutive placements in plan order. Inspections and
                existing groups mark the end.
              </small>
              <div className="wo-pair">
                <label>
                  From
                  <select
                    value={step.from}
                    onChange={(e) =>
                      write({ from: e.target.value as Approach }, true)
                    }
                  >
                    {approaches.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Travel (mm)
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    step="any"
                    placeholder={Number(travel.toFixed(2)).toString()}
                    value={step.travel ?? ''}
                    onChange={(e) => {
                      const v = e.target.valueAsNumber
                      if (e.target.value === '') {
                        write({ travel: undefined }, true)
                      } else if (Number.isFinite(v) && v >= 0 && v <= 1000000) {
                        write({ travel: v }, true)
                      }
                    }}
                  />
                </label>
              </div>
              <label className="wo-color">
                Moving color
                <input
                  type="color"
                  value={op.moving}
                  onChange={(e) => configure({ moving: e.target.value })}
                />
              </label>
              <label className="wo-color">
                Mating color
                <input
                  type="color"
                  value={op.fixed}
                  onChange={(e) => configure({ fixed: e.target.value })}
                />
              </label>
              {candidates.length > 0 && (
                <details className="wo-targets">
                  <summary>Mating parts ({op.targets.length})</summary>
                  {candidates.map(({ key }) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={op.targets.includes(key)}
                        onChange={(e) =>
                          configure({
                            targets: e.target.checked
                              ? [...op.targets, key]
                              : op.targets.filter((k) => k !== key),
                          })
                        }
                      />
                      {label(key)}
                    </label>
                  ))}
                </details>
              )}
            </>
          )}
          <label>
            Tool
            <input
              value={step.tool}
              maxLength={160}
              onChange={(e) => write({ tool: e.target.value })}
            />
          </label>
          <label>
            Acceptance check
            <textarea
              rows={3}
              value={step.check}
              maxLength={2000}
              onChange={(e) => write({ check: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <>
          <div className="wo-copy">
            <h2>{step.title || 'Untitled operation'}</h2>
            <p>{step.instruction || 'Add instructions before use.'}</p>
          </div>
          <div className="wo-spec">
            <h3>{placing ? 'Motion' : 'Inspection'}</h3>
            {placing && (
              <div className="wo-stroke">
                <CustomIcon name="rotate" aria-hidden="true" />
                {Number(travel.toFixed(2))} mm from {step.from}
              </div>
            )}
            <details>
              <summary>
                <i style={{ background: op.moving }} />
                {placing ? 'Moving' : 'Inspect'}
                <span>{op.members.length}</span>
              </summary>
              <p>{op.members.map(label).join(', ')}</p>
            </details>
            {op.targets.length > 0 && (
              <details>
                <summary>
                  <i style={{ background: op.fixed }} />
                  Mating<span>{op.targets.length}</span>
                </summary>
                <p>{op.targets.map(label).join(', ')}</p>
              </details>
            )}
          </div>
          {step.tool && (
            <div className="wo-spec">
              <h3>Tool</h3>
              <p>{step.tool}</p>
            </div>
          )}
          <div className="wo-spec">
            <h3>
              <CustomIcon name="clipboardCheckmark" aria-hidden="true" />
              Acceptance check
            </h3>
            <p>{step.check || 'Add a check before use.'}</p>
          </div>
        </>
      )}
      {messages.map((m) => (
        <p className="wo-warning" key={m}>
          {m}
        </p>
      ))}
    </fieldset>
  )
}
