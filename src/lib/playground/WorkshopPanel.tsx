import { createBenchWheel } from '@src/lib/playground/benchWheel'
import type {
  WorkshopProject,
  WorkshopProjects,
} from '@src/lib/playground/bridge'
import PlayIcon from '@src/lib/playground/PlayIcon'
import type { PlayerScene } from '@src/lib/playground/standalone/remoteScene'
import {
  type BenchAction,
  type BenchMenu,
  keyboardProject,
  keyboardUrl,
} from '@src/lib/playground/workshopProject'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import css from './WorkshopPanel.module.css'

function BenchActions({
  present,
  act,
  title,
  canChoose,
  busy,
  issue,
}: BenchMenu & {
  present: PlayerScene['setBenchMenu']
  act: (action: BenchAction) => void
}) {
  const local = useRef<HTMLDivElement>(null)
  const show = useRef<((menu: BenchMenu) => void) | undefined>(undefined)
  const onAction = useRef(act)
  useLayoutEffect(() => {
    onAction.current = act
  }, [act])
  useLayoutEffect(() => {
    const dispatch = (action: BenchAction) => onAction.current(action)
    // The read-only demo and older saves have no game-side menu hook.
    const display = present ?? createBenchWheel(local.current!, dispatch)
    show.current = (menu) => display(menu, dispatch)
    return () => {
      show.current = undefined
      display(null)
    }
  }, [present])
  useLayoutEffect(() => {
    show.current?.({ title, canChoose, busy, issue })
  }, [present, title, canChoose, busy, issue])
  return present ? null : <div ref={local} data-hud="workshop" />
}

export default function WorkshopPanel({
  station,
  scene,
  projects,
  expanded,
  close,
  ask,
}: {
  station?: string
  scene?: PlayerScene
  projects?: WorkshopProjects
  expanded: boolean
  close: () => void
  ask?: (title: string) => void
}) {
  const [inspecting, setInspecting] = useState(false)
  const [selected, select] = useState<WorkshopProject>()
  const [busy, setBusy] = useState(!!projects)
  const [issue, setIssue] = useState('')
  const [attempt, retry] = useState(0)
  const [render, setRender] = useState({
    loading: false,
    hasModel: false,
    error: '',
  })
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!projects) return
    let current = true
    setBusy(true)
    void projects
      .load(station)
      .then(
        (project) => {
          if (current) select(project)
        },
        () => {
          if (current) setIssue('Choose a KCL file to reconnect your project.')
        }
      )
      .finally(() => {
        if (current) setBusy(false)
      })
    return () => {
      current = false
    }
  }, [projects, station])
  const demo = !station && !selected && !busy
  const model = selected ?? (demo ? keyboardProject : undefined)
  useEffect(() => {
    if (!expanded) setInspecting(false)
    else if (station || inspecting)
      button.current?.focus({ preventScroll: true })
  }, [expanded, inspecting, station])
  useEffect(() => {
    // Keep the local path and the navigation callback in the host.
    if (station) return
    scene?.setWorkshop?.({
      title: model?.title ?? 'Workbench',
      file: model?.file ?? '',
      keyboard: model?.keyboard ?? false,
      demo,
      focused: expanded && inspecting,
    })
  }, [scene, model, demo, expanded, inspecting, station])
  useEffect(() => {
    if (station || !scene?.setWorkshopGeometry) return
    scene.setWorkshopGeometry(null)
    setRender({ loading: false, hasModel: false, error: '' })
  }, [scene, selected, station])
  useEffect(() => {
    if (station || !selected || !scene?.setWorkshopGeometry) return
    return selected.watch((result) => {
      if (result.state === 'ready') scene.setWorkshopGeometry?.(result.geometry)
      setRender((previous) => ({
        loading: result.state === 'loading',
        hasModel: result.state === 'ready' || previous.hasModel,
        error: result.state === 'error' ? result.message : '',
      }))
    })
  }, [scene, selected, station, attempt])
  async function run(
    action: () => Promise<WorkshopProject | Error | undefined>
  ) {
    if (busy) return
    setBusy(true)
    setIssue('')
    try {
      const result = await action()
      if (result instanceof Error) setIssue(result.message)
      else if (result) {
        select(result)
        if (!station) setInspecting(true)
      }
    } catch {
      setIssue('Could not open the KCL project. Choose the file again.')
    } finally {
      setBusy(false)
    }
  }
  if (!expanded) return null
  if (!station && !inspecting) {
    return (
      <BenchActions
        present={scene?.setBenchMenu}
        title={model?.title ?? 'Loading…'}
        busy={busy}
        issue={issue}
        canChoose={!!projects}
        act={(action) => {
          if (busy) return
          if (action === 'close') close()
          if (action === 'inspect') setInspecting(true)
          if (action === 'choose' && projects) void run(() => projects.choose())
          if (action === 'open') {
            if (selected) void run(selected.open)
            else if (demo)
              window.open(keyboardUrl, '_blank', 'noopener,noreferrer')
          }
        }}
      />
    )
  }
  return (
    <section
      className={css.panel}
      data-hud="workshop"
      aria-label="KCL workbench"
      onKeyDown={(e) => {
        if (e.key === 'Tab') e.stopPropagation()
        if (
          !station &&
          e.code === 'KeyE' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey
        ) {
          e.stopPropagation()
          e.preventDefault()
          if (!e.repeat) setInspecting(false)
        }
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <header>
        <span>
          {station
            ? station === 'main'
              ? 'Hub project'
              : `Station ${station.toUpperCase()}`
            : 'Workbench'}
        </span>
        <button
          type="button"
          ref={button}
          onClick={close}
          aria-label="Close workbench"
        >
          <PlayIcon name="close" />
        </button>
      </header>
      <h3>{model?.title ?? 'KCL project'}</h3>
      {model && <p>{demo ? '11 MX switches · EC11 encoder' : model.file}</p>}
      {!station && (demo || render.hasModel) && <p>Drag to rotate the view.</p>}
      {render.loading && (
        <p role="status">
          {render.hasModel ? 'Updating model…' : 'Rendering model…'}
        </p>
      )}
      {render.error && (
        <>
          <p role="alert">
            {render.error}
            {render.hasModel && ' Showing the last successful build.'}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => retry((n) => n + 1)}
          >
            Retry render
          </button>
        </>
      )}
      {!station ? (
        <button
          type="button"
          className={css.open}
          onClick={() => setInspecting(false)}
        >
          <kbd>E</kbd> Workbench actions
        </button>
      ) : (
        <>
          {busy && !selected ? (
            <p role="status">Loading project…</p>
          ) : selected ? (
            <button
              type="button"
              className={css.open}
              disabled={busy}
              onClick={() => void run(selected.open)}
            >
              Open in new tab <PlayIcon name="external" />
            </button>
          ) : (
            <p>
              {projects
                ? 'Choose a KCL file to link this station.'
                : 'Open this hub in Zoo Design Studio to link a KCL file.'}
            </p>
          )}
          {projects && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => projects.choose(station))}
            >
              <PlayIcon name="cube" />
              {selected ? 'Change project' : 'Link project'}
            </button>
          )}
        </>
      )}
      {ask && model && !station && (
        <button type="button" disabled={busy} onClick={() => ask(model.title)}>
          <PlayIcon name="spark" />
          Adapt tools with Zookeeper
        </button>
      )}
      {issue && <p role="alert">{issue}</p>}
    </section>
  )
}
