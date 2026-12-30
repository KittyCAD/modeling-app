import { toProjectRelativePath } from '@src/lib/paths'
import type { Text } from '@codemirror/state'
import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from '@floating-ui/dom'
import { CustomIcon } from '@src/components/CustomIcon'
import type {
  BinaryProblem,
  Problem,
} from '@src/lib/editorProblems/registry/contract'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import { type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** Both surfaces share the same ordered messages. Only the status bar offers a choice of fixer. */
export function ProblemButton({
  trigger,
  problems,
  doc,
  root,
  label,
  action,
  fix,
  picker,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  problems: readonly (Problem | BinaryProblem)[]
  doc?: Text
  root: string
  label?: string
  action?: string
  fix: () => void
  picker?: { open: boolean; show: () => void }
}) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [preview, setPreview] = useState(false)
  const visible = preview && !picker?.open && !!problems.length
  const show = () => {
    clearTimeout(timer.current)
    setPreview(true)
  }
  // A layout change can put the button under a stationary pointer.
  const hover = () => {
    clearTimeout(timer.current)
    if (!preview) timer.current = setTimeout(show, 140)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setPreview(false)
  }
  const leave = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (document.activeElement !== trigger.current) setPreview(false)
    }, 140)
  }
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    const anchor = trigger.current
    const floating = panel.current
    if (!visible || !anchor || !floating) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(false)
    }
    document.addEventListener('keydown', escape)
    const stop = autoUpdate(anchor, floating, () => {
      void computePosition(anchor, floating, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [offset(4), flip(), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        Object.assign(floating.style, {
          left: x + 'px',
          top: y + 'px',
          visibility: 'visible',
        })
      })
    })
    return () => {
      stop()
      document.removeEventListener('keydown', escape)
    }
  }, [visible, trigger])
  const errors = problems.filter((item) => item.severity === 'error').length
  const warnings = problems.filter((item) => item.severity === 'warning').length
  const info = problems.length - errors - warnings
  const counts =
    errors +
    ' error' +
    (errors === 1 ? '' : 's') +
    ', ' +
    warnings +
    ' warning' +
    (warnings === 1 ? '' : 's') +
    (info
      ? ', ' + info + ' informational ' + (info === 1 ? 'message' : 'messages')
      : '')
  const hint =
    action && (picker ? action + '. Right-click for options.' : action)
  const size = picker ? 'h-7 gap-1 px-2' : 'h-4 min-w-5 px-1'
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={
          defaultStatusBarItemClassNames +
          ' group/problems !gap-0 !p-0 min-w-7 shrink-0'
        }
        aria-label={[label, counts, hint].filter(Boolean).join('. ')}
        aria-describedby={visible ? id : undefined}
        disabled={!problems.length}
        aria-disabled={!action}
        aria-haspopup={picker && action ? 'listbox' : undefined}
        aria-expanded={action ? picker?.open : undefined}
        onFocus={show}
        onBlur={hide}
        onMouseMove={hover}
        onMouseLeave={leave}
        onClick={() => {
          if (action) {
            hide()
            fix()
          }
        }}
        onContextMenu={
          picker && action
            ? (event) => {
                event.preventDefault()
                hide()
                picker.show()
              }
            : undefined
        }
      >
        <span
          aria-hidden
          className={
            'inline-flex overflow-hidden tabular-nums text-xs font-medium ' +
            (picker ? 'rounded-md' : 'rounded-full')
          }
        >
          {(picker || errors > 0) && (
            <span
              className={
                'inline-flex items-center justify-center ' +
                size +
                (errors ? ' bg-destroy-70 text-white' : '')
              }
            >
              {picker && (
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current">
                  <CustomIcon name="close" className="h-3 w-3" />
                </span>
              )}
              {errors}
            </span>
          )}
          {(picker || warnings > 0) && (
            <span
              className={
                'inline-flex items-center justify-center ' +
                size +
                (warnings ? ' bg-warn-10 text-chalkboard-110' : '')
              }
            >
              {picker && (
                <CustomIcon name="triangleExclamation" className="h-4 w-4" />
              )}
              {warnings}
            </span>
          )}
          {info > 0 && (
            <span
              className={
                'inline-flex items-center justify-center bg-chalkboard-30 text-chalkboard-110 dark:bg-chalkboard-80 dark:text-chalkboard-10 group-hover/problems:bg-chalkboard-40 group-focus-visible/problems:bg-chalkboard-40 dark:group-hover/problems:bg-chalkboard-70 dark:group-focus-visible/problems:bg-chalkboard-70 ' +
                size
              }
            >
              {picker && (
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current font-semibold">
                  i
                </span>
              )}
              {info}
            </span>
          )}
        </span>
      </button>
      {visible &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="tooltip"
            onMouseEnter={show}
            onMouseLeave={leave}
            className="invisible fixed z-50 w-80 max-w-[calc(100vw-16px)] overflow-hidden rounded-lg border b-4 bg-default text-xs text-default shadow-lg"
          >
            <ul className="m-0 max-h-[45vh] list-none overflow-auto overscroll-contain p-0">
              {problems.map((item) => {
                const { severity, message } = item
                const location =
                  'path' in item ? undefined : (item.origin ?? item)
                const source = 'path' in item ? item.path : item.origin?.path
                const path = source && toProjectRelativePath(root, source)
                const line =
                  location &&
                  ('doc' in location ? location.doc : doc)?.lineAt(
                    location.from
                  )
                return (
                  <li
                    key={JSON.stringify([
                      path,
                      location?.from,
                      location?.to,
                      message,
                      severity,
                    ])}
                    className="border-b b-4 px-3 py-2 last:border-b-0"
                  >
                    <div className="mb-1 flex items-center gap-2 font-medium">
                      {severity === 'error' ? (
                        <span className="text-destroy-80 dark:text-destroy-30">
                          Error
                        </span>
                      ) : severity === 'warning' ? (
                        <span className="text-warn-80 dark:text-warn-30">
                          Warning
                        </span>
                      ) : (
                        <span className="text-2">Info</span>
                      )}
                      {line && location && (
                        <span className="text-2">
                          Line {line.number}, column{' '}
                          {location.from - line.from + 1}
                        </span>
                      )}
                    </div>
                    {path && (
                      <div className="mb-1 font-mono [overflow-wrap:anywhere]">
                        {path}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {message}
                    </div>
                  </li>
                )
              })}
            </ul>
            {hint && (
              <div className="border-t b-4 bg-2 px-3 py-2 text-2">{hint}</div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
