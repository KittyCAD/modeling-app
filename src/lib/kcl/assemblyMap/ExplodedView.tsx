import { useSignals } from '@preact/signals-react/runtime'
import { LocalRendererLoading } from '@src/clientSideScene/localRenderer/LocalRendererLoading'
import { ActionButton } from '@src/components/ActionButton'
import { AssemblyPath } from '@src/lib/kcl/assemblyMap/AssemblyPath'
import { AssemblyError } from '@src/lib/kcl/assemblyMap/AssemblyError'
import {
  assemblyTitle,
  type VerticalResult,
} from '@src/lib/kcl/assemblyMap/vertical'
import type { AssemblySession } from '@src/lib/kcl/exploded/session'
import { reportRejection } from '@src/lib/trap'
import { useLayoutEffect, useRef, useState } from 'react'
import shared from './VerticalView.module.css'
import styles from './ExplodedView.module.css'

export function ExplodedView({
  data,
  session,
}: {
  data: VerticalResult
  session: AssemblySession
}) {
  useSignals()
  const host = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const status = session.status.value
  const hover = session.hover.value
  const { trail, parts, back, canExpand } = session.navigation.value
  function reassemble(path?: string) {
    session.view?.back(path)
    session.canvas.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!host.current) return
    session.canvas.className = styles.canvas
    session.canvas.tabIndex = 0
    session.canvas.setAttribute('role', 'group')
    session.canvas.setAttribute('aria-label', 'Exploded assembly canvas')
    session.canvas.setAttribute(
      'aria-description',
      'Use the arrow keys to rotate a single part. Press Escape to reassemble.'
    )
    session.attach(host.current, attempt > 0).catch(reportRejection)
    return session.detach
  }, [session, attempt])
  return (
    <>
      <div className={shared.toolbar}>
        <AssemblyPath
          data={data}
          items={trail.map((path, level) => ({
            path,
            onClick:
              level < trail.length - 1 || (level === 0 && back)
                ? () => reassemble(path)
                : undefined,
          }))}
        />
        {back && (
          <ActionButton
            Element="button"
            type="button"
            size="sm"
            variant="ghost"
            tabIndex={0}
            title="Reassemble one level (Esc)"
            onClick={() => reassemble()}
          >
            Back
          </ActionButton>
        )}
      </div>
      <div className={styles.map}>
        <div
          className="sr-only focus-within:not-sr-only focus-within:max-h-[40%] focus-within:overflow-auto"
          role="group"
          aria-label="Assembly parts"
        >
          {parts.map((path) => (
            <ActionButton
              Element="button"
              type="button"
              variant="ghost"
              size="sm"
              key={path}
              onClick={() => {
                session.view?.open(path)
                session.canvas.focus({ preventScroll: true })
              }}
            >
              {assemblyTitle(data, path)}
            </ActionButton>
          ))}
        </div>
        <div
          className={styles.viewport}
          ref={host}
          aria-busy={status !== 'ready' && !(status instanceof Error)}
        />
        {status instanceof Error ? (
          <div className="absolute inset-0 grid place-items-center overflow-auto p-2">
            <AssemblyError
              title="Couldn’t open assembly"
              error={status}
              retry={() => setAttempt((n) => n + 1)}
            />
          </div>
        ) : status !== 'ready' ? (
          <LocalRendererLoading
            host={status === 'connecting' ? undefined : status}
          />
        ) : (
          <>
            {!back && (
              <span className={styles.hint}>
                {canExpand
                  ? 'Click to explode · Drag to rotate'
                  : data.graph.modules.get(data.graph.root)?.imports.length
                    ? 'No separate parts identified. Drag to rotate.'
                    : 'Drag to rotate'}
              </span>
            )}
            {hover && <div className={styles.inspector}>{hover}</div>}
          </>
        )}
      </div>
    </>
  )
}
