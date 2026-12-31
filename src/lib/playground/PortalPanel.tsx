import type { PortalProject, PortalProjects } from '@src/lib/playground/bridge'
import PlayIcon from '@src/lib/playground/PlayIcon'
import type { PortalRequest } from '@src/lib/playground/standalone/remoteScene'
import { isErr } from '@src/lib/trap'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import css from './PortalPanel.module.css'

type Props = {
  request: PortalRequest
  suggested?: string
  projects: PortalProjects
  blocked: boolean
  close: (saved?: { name: string; linked: boolean }) => void
}

export default function PortalPanel(props: Props) {
  const { id, enter } = props.request
  return <PortalDialog key={`${id}-${enter}`} {...props} />
}

function PortalDialog({ request, suggested, projects, blocked, close }: Props) {
  const title = useId()
  const hint = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const opening = useRef<AbortController>(undefined)
  const [initial] = useState(() => projects.load(request.id, suggested))
  const [project, select] = useState<PortalProject | undefined>(initial)
  const [name, setName] = useState(request.name)
  const [confirm, setConfirm] = useState(request.enter && !!initial)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) {
      return
    }
    element.showModal()
    return () => {
      opening.current?.abort()
      element.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (confirm) {
      cancel.current?.focus()
    } else {
      input.current?.focus()
      input.current?.select()
    }
  }, [confirm])

  function dismiss() {
    opening.current?.abort()
    dialog.current?.close()
    close()
  }

  async function run(action: 'choose' | 'open') {
    if (busy || (action === 'open' && blocked)) {
      return
    }
    setBusy(true)
    setIssue('')
    try {
      let result: PortalProject | Error | undefined
      if (action === 'open') {
        if (!initial) return
        opening.current = new AbortController()
        result = await projects.open(
          request.id,
          initial,
          opening.current.signal
        )
      } else {
        result = await projects.choose()
      }
      if (!dialog.current?.open) {
        return
      }
      if (isErr(result)) {
        setIssue(result.message)
      } else if (action === 'open') {
        dismiss()
      } else if (result) {
        select(result)
      }
    } catch {
      if (dialog.current?.open) {
        setIssue(
          action === 'open'
            ? 'Could not open this project. Check the link and try again.'
            : 'Could not choose a project. Try again.'
        )
      }
    } finally {
      if (dialog.current?.open) {
        setBusy(false)
      }
    }
  }

  function save() {
    if (busy || confirm) {
      return
    }
    if (project !== initial) {
      const error = projects.save(request.id, project, suggested)
      if (isErr(error)) {
        setIssue(error.message)
        return
      }
    }
    dialog.current?.close()
    close({ name: name.trim() || request.defaultName, linked: !!project })
  }

  return (
    <dialog
      className={css.panel}
      ref={dialog}
      aria-labelledby={title}
      data-hud="portal"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <header>
          <h2 id={title}>{confirm ? 'Open project?' : 'Edit portal'}</h2>
          <span>{request.id.toUpperCase()}</span>
        </header>
        {confirm ? (
          <p>{request.name} opens this project in a new tab.</p>
        ) : (
          <div>
            <label>
              Portal name
              <input
                ref={input}
                type="text"
                autoComplete="off"
                maxLength={28}
                placeholder={request.defaultName}
                value={name}
                aria-describedby={hint}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            <p id={hint}>Clear the name to restore {request.defaultName}.</p>
          </div>
        )}
        <div>
          {!confirm && <strong>Destination</strong>}
          <div className={css.destination}>
            <div className={css.project}>
              {project ? (
                <>
                  <strong>{project.title}</strong>
                  <p>
                    {project.workspace === 'playground' ? 'Play' : 'Design'}
                  </p>
                </>
              ) : request.destination ? (
                <>
                  <strong>{request.destination}</strong>
                  <p>Built-in project</p>
                </>
              ) : (
                <p>Not linked</p>
              )}
            </div>
            {!confirm && (
              <div className={css.actions}>
                <button
                  type="button"
                  className={css.choose}
                  disabled={busy}
                  onClick={() => void run('choose')}
                >
                  {busy ? 'Choosing…' : project ? 'Change' : 'Link project'}
                </button>
                {project && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      select(undefined)
                      setIssue('')
                    }}
                  >
                    Unlink
                  </button>
                )}
              </div>
            )}
          </div>
          <p>
            {confirm
              ? 'Switch back to this tab to return.'
              : 'Names and links are saved on this device for this project.'}
          </p>
        </div>
        {issue && <p role="alert">{issue}</p>}
        {confirm && blocked && (
          <output>Finish the current edit before opening a project.</output>
        )}
        <footer>
          {confirm && (
            <button
              type="button"
              disabled={busy}
              className={css.edit}
              onClick={() => {
                setConfirm(false)
                setIssue('')
              }}
            >
              Edit portal
            </button>
          )}
          <div className={css.actions}>
            <button type="button" ref={cancel} onClick={dismiss}>
              Cancel
            </button>
            {confirm ? (
              <button
                type="button"
                className={css.primary}
                disabled={busy || blocked}
                onClick={() => void run('open')}
              >
                <PlayIcon name="external" />
                {busy ? 'Opening…' : 'Open project'}
              </button>
            ) : (
              <button type="submit" className={css.primary} disabled={busy}>
                Save
              </button>
            )}
          </div>
        </footer>
      </form>
    </dialog>
  )
}
