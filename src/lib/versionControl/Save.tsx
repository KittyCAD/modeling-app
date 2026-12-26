import { CustomIcon } from '@src/components/CustomIcon'
import type {
  Access,
  Revision,
  RevisionTools,
  Saved,
  SaveRequest,
} from '@src/lib/versionControl/registry/contract'
import { SaveBlocked } from '@src/lib/versionControl/registry/contract'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** Keep only a request key and timestamp across reloads when a checkpoint
 * might have succeeded. Its immutable parent, name and note identify a retry.
 * No filenames, project data or account identifiers are written to storage. */
async function requestKey(action: SaveRequest, owner?: string) {
  const { revision, title, description, target } = action
  const input = new TextEncoder().encode(
    JSON.stringify([owner, target, revision, title, description])
  )
  const digest = await crypto.subtle.digest('SHA-256', input)
  const key = `studio.history.retry.${Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')}`
  let id = action.requestId
  try {
    const [stamp, previous] = localStorage.getItem(key)?.split('|') ?? []
    const age = Date.now() - Number(stamp)
    if (
      previous &&
      age >= 0 &&
      age < 24 * 60 * 60 * 1000 &&
      /^[a-f0-9-]{36}$/.test(previous)
    ) {
      id = previous
    } else {
      localStorage.setItem(key, `${String(Date.now())}|${id}`)
    }
  } catch {
    /* An in-memory key still covers retries in this dialog. */
  }
  return {
    id,
    fresh: id === action.requestId,
    complete() {
      try {
        if (localStorage.getItem(key)?.endsWith(`|${id}`)) {
          localStorage.removeItem(key)
        }
      } catch {
        /* Storage can be unavailable in private windows. */
      }
    },
  }
}

type Props = {
  version: Revision
  tools: RevisionTools
  access: Access
  kind: SaveRequest['kind']
  owner?: string
  close: () => void
  saved: (result: Saved, name: string) => void
}
export function Save({
  version,
  tools,
  access,
  kind,
  owner,
  close,
  saved,
}: Props) {
  const checkpoint = kind === 'checkpoint'
  const [name, rename] = useState(checkpoint ? '' : `${version.title} · Copy`)
  const [note, describe] = useState('')
  const [state, set] = useState<'edit' | 'sending' | 'uncertain'>('edit')
  const [reason, explain] = useState('')
  const action = useRef<SaveRequest | undefined>(undefined)
  const active = useRef<AbortController | undefined>(undefined)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const root = modal.current
    root?.showModal()
    return () => {
      active.current?.abort()
      root?.close()
    }
  }, [])
  const saving = state === 'sending'
  const blocked = Boolean(reason) || (state === 'uncertain' && !checkpoint)
  const label = checkpoint ? 'Create checkpoint' : 'Create workspace'
  async function save() {
    const title = name.trim(),
      description = note.trim()
    if (!title || active.current || blocked) {
      return
    }
    const controller = new AbortController()
    active.current = controller
    set('sending')
    const signal = controller.signal
    const previous = action.current
    const request: SaveRequest = {
      kind,
      revision: version.id,
      title,
      description,
      target: access.target,
      requestId:
        previous &&
        previous.title === title &&
        previous.description === description
          ? previous.requestId
          : crypto.randomUUID(),
    }
    action.current = request
    let key: Awaited<ReturnType<typeof requestKey>> | undefined
    try {
      key = checkpoint ? await requestKey(request, owner) : undefined
      signal.throwIfAborted()
      if (key) {
        request.requestId = key.id
      }
      const result = await tools.save(request, signal)
      if (!signal.aborted) {
        key?.complete()
        saved(result, title)
      }
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof SaveBlocked && state !== 'uncertain') {
          if (key?.fresh) {
            key.complete()
          }
          explain(error.message)
          set('edit')
        } else {
          set('uncertain')
        }
      }
    } finally {
      active.current = undefined
    }
  }
  return createPortal(
    <dialog
      className="vh-save"
      ref={modal}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) {
          close()
        }
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <header>
          <CustomIcon
            name={checkpoint ? 'floppyDiskArrow' : 'folderPlus'}
            aria-hidden
          />
          <h2>{label}</h2>
        </header>
        <section>
          <p>
            {checkpoint
              ? 'Save a named child of this version in the same project. The current version stays in place.'
              : 'Restore this saved version as a separate, editable cloud project. The original and its history stay intact.'}
          </p>
          <div className="vh-from">
            <span>Source</span>
            <strong>{version.title}</strong>
            <code>{version.label}</code>
          </div>
          {!checkpoint && (
            <div className="vh-from">
              <span>Destination</span>
              <strong>{access.location}</strong>
            </div>
          )}
          <label>
            {checkpoint ? 'Checkpoint name' : 'Workspace name'}
            <input
              type="text"
              placeholder={
                checkpoint ? 'e.g. Approved for prototype' : 'Project title'
              }
              required
              maxLength={120}
              value={name}
              onChange={(e) => rename(e.target.value)}
              disabled={saving || blocked}
            />
          </label>
          {checkpoint && (
            <label>
              Note (optional)
              <textarea
                rows={3}
                maxLength={1200}
                placeholder="Why keep this version?"
                value={note}
                onChange={(e) => describe(e.target.value)}
                disabled={saving || blocked}
              />
            </label>
          )}
          <small>
            Only files saved in this snapshot are included. Pending edits in
            Studio stay in the original workspace.
          </small>
          {reason && <p role="alert">{reason} No changes were sent.</p>}
          {state === 'uncertain' && (
            <p role="alert">
              {checkpoint
                ? 'Save unconfirmed. Check the timeline or retry with the same name and note.'
                : 'Creation unconfirmed. Check Home before making another copy.'}
            </p>
          )}
        </section>
        <footer>
          <button type="button" disabled={saving} onClick={close}>
            {blocked ? 'Close' : 'Cancel'}
          </button>
          <button
            type="submit"
            className="vh-primary"
            disabled={!name.trim() || saving || blocked}
          >
            {saving
              ? 'Saving…'
              : state === 'uncertain' && checkpoint
                ? 'Retry save'
                : label}
          </button>
        </footer>
      </form>
    </dialog>,
    document.body
  )
}
