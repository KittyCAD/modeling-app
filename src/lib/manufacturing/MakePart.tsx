import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { ManufactureWidget } from '@src/lib/home/Widgets'
import type {
  FactoryAccount,
  FactoryDraft,
} from '@src/lib/manufacturing/account'
import type { FactoryOptions } from '@src/lib/manufacturing/api'
import { Specifications } from '@src/lib/manufacturing/JobForm'
import type { Part } from '@src/lib/manufacturing/part'
import {
  type Binding,
  PartDropzone,
  usePartPicker,
} from '@src/lib/manufacturing/PartPicker'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import styles from './Factory.module.css'

export function MakePart({ binding }: { binding?: Binding }) {
  useSignals()
  const { registry } = useApp()
  const state = registry.optional(factoryService)?.value
  return (
    <div className={`${styles.area} ${styles.handoff}`}>
      <QuoteSetup
        key={state && 'account' in state ? state.generation : 'unavailable'}
        binding={binding}
      />
    </div>
  )
}

function QuoteSetup({ binding }: { binding?: Binding }) {
  useSignals()
  const { registry } = useApp()
  const tabs = registry.required(workspaceTabsService)
  const management = tabs.library.management.value
  const tabId = tabs.activeId.value
  const factory = registry.optional(factoryService)
  const state = factory?.value
  const account = state && 'account' in state ? state.account : undefined
  const draft = account?.draft.value
  const opening = binding?.opening
  const root = opening?.project.value.contents.path
  const activePath = binding?.activePath
  const workspace = !binding
    ? 'manufacture'
    : !activePath
      ? 'manufacture-project'
      : /\.kcl$/i.test(activePath)
        ? 'manufacture-kcl'
        : 'manufacture-file'
  const available = management?.options.some(
    (option) => option.id === workspace
  )
  const [file, setFile] = useState<Part>()
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [replace, setReplace] = useState<FactoryDraft>()
  const [problem, setProblem] = useState('')
  const blocked = account?.pending.value || account?.uncertain.value

  const { selected, chooseProjectPart, chooseFile, busy, error } =
    usePartPicker({
      binding,
      select(part, projectRoot) {
        if (!projectRoot) {
          setFile(part)
          return
        }
        const tab = tabs.items
          .peek()
          .find((item) => item.id === tabs.activeId.peek())
        if (
          !opening ||
          !tab ||
          tab.id !== tabId ||
          tab.scope !== 'file' ||
          tab.opening !== opening ||
          tab.file !== part.entry ||
          opening.signal.aborted ||
          registry.required(projectSessionService).currentSession.peek() !==
            opening
        ) {
          setProblem('The model or quote changed. Try again.')
          return
        }
        prepare(part, projectRoot)
      },
    })

  const existing = draft?.receipt ? undefined : draft?.part
  const resume = !selected && !file && existing
  const conflict =
    existing &&
    !resume &&
    (file || draft?.projectRoot !== root || existing.entry !== selected)
  const fields = {
    ...(conflict || draft?.receipt ? undefined : draft?.fields),
    ...edits,
  }

  async function open(next?: FactoryDraft) {
    if (!management || !available) return
    if (account && next) account.draft.value = next
    try {
      await management.select(workspace)
    } catch {
      if (account && draft && account.draft.peek() === next)
        account.draft.value = draft
      setProblem('Could not open Manufacture. Try again.')
    }
  }

  function prepare(part?: Part, projectRoot?: string) {
    if (
      !account ||
      factory?.peek() !== state ||
      account.draft.peek() !== draft ||
      account.pending.peek() ||
      account.uncertain.peek() ||
      tabs.activeId.peek() !== tabId
    ) {
      setProblem('The model or quote changed. Try again.')
      return
    }
    void open({ part, projectRoot, fields })
  }

  if (!available) {
    return (
      <div className={styles.make}>
        <ManufactureWidget />
      </div>
    )
  }

  const confirming = conflict && replace === draft && !blocked
  const model = selected ?? file?.entry ?? existing?.entry
  return (
    <form
      className={styles.make}
      onSubmit={(event) => {
        event.preventDefault()
        setProblem('')
        if (!account || resume || blocked) void open()
        else if (conflict && replace !== draft) setReplace(draft)
        else if (selected) chooseProjectPart()
        else prepare(file)
      }}
    >
      <ManufactureWidget
        startAction={
          <>
            {confirming && (
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => setReplace(undefined)}
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              className={styles.primary}
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? (
                'Preparing…'
              ) : confirming ? (
                'Replace draft'
              ) : blocked ? (
                'Check Factory job'
              ) : resume ? (
                'Continue draft'
              ) : (
                <span>
                  Manufacture
                  <span className={styles.fullLabel}> your design</span>
                </span>
              )}
            </button>
          </>
        }
      >
        <div className={styles.setup}>
          {model ? (
            <div className={styles.model}>
              <CustomIcon
                name="model"
                className="h-4 w-4 shrink-0 text-2"
                aria-hidden
              />
              <span className="truncate" dir="rtl" title={model}>
                <bdi>{model}</bdi>
              </span>
              {file && (
                <button
                  type="button"
                  className="m-0 ml-auto rounded border-0 p-1"
                  aria-label="Remove file"
                  onClick={() => setFile(undefined)}
                >
                  <CustomIcon name="close" className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          ) : account && !blocked ? (
            <PartDropzone compact chooseFile={chooseFile} busy={busy} />
          ) : null}
          {blocked ? (
            <span role="status" className="text-xs text-2">
              Check the current Factory job before starting another.
            </span>
          ) : resume ? (
            <div className="text-xs text-2">
              {[
                existing.source,
                fields.material,
                fields.finish,
                fields.quantity && `Qty ${fields.quantity}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          ) : account ? (
            <QuickSpecs
              account={account}
              fields={fields}
              busy={busy}
              edit={(name, value) =>
                setEdits((prev) => ({ ...prev, [name]: value }))
              }
            />
          ) : null}
          {(error || problem) && (
            <span role="alert" className="text-xs">
              {error || problem}
            </span>
          )}

          {confirming && (
            <span className="text-xs">
              Replace the draft for {existing.source} / {existing.entry}?
            </span>
          )}
        </div>
      </ManufactureWidget>
    </form>
  )
}

function QuickSpecs({
  account,
  fields,
  edit,
  busy,
}: {
  account: FactoryAccount
  fields: Readonly<Record<string, string>>
  edit: (name: string, value: string) => void
  busy: boolean
}) {
  const [catalog, setCatalog] = useState<FactoryOptions>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    account
      .options(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (result.materials.length && result.finishes.length)
          setCatalog(result)
        else setFailed(true)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [account, attempt])

  if (failed)
    return (
      <div className="flex items-center justify-between gap-2 text-xs text-2">
        <span role="status">Factory options unavailable</span>
        <button
          type="button"
          className={styles.secondary}
          onClick={() => retry(attempt + 1)}
        >
          Retry
        </button>
      </div>
    )
  if (!catalog)
    return (
      <span role="status" className="text-xs text-2">
        Loading Factory options…
      </span>
    )
  return (
    <fieldset className={styles.specs} disabled={busy}>
      <Specifications
        catalog={catalog}
        optional
        input={(name, fallback = '') => ({
          name,
          value: fields[name] ?? fallback,
          onChange(event) {
            edit(name, event.currentTarget.value)
          },
        })}
      />
    </fieldset>
  )
}
