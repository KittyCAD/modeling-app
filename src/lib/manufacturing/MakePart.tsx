import { useSignals } from '@preact/signals-react/runtime'
import { useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import type { FactoryDraft } from '@src/lib/manufacturing/account'
import { type Binding, usePartPicker } from '@src/lib/manufacturing/PartPicker'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import styles from './Factory.module.css'

export function MakePart({ binding }: { binding: Binding }) {
  useSignals()
  const { registry } = useApp()
  const tabs = registry.required(workspaceTabsService)
  const management = tabs.library.management.value
  const tabId = tabs.activeId.value
  const factory = registry.required(factoryService)
  const state = factory.value
  const account = 'account' in state ? state.account : undefined
  const draft = account?.draft.value
  const { opening, activePath } = binding
  const root = opening.project.value.contents.path
  const workspace =
    activePath && /\.kcl$/i.test(activePath)
      ? 'manufacture-kcl'
      : 'manufacture-file'
  const available = management?.options.some(
    (option) => option.id === workspace
  )
  const [replace, setReplace] = useState<FactoryDraft>()
  const [problem, setProblem] = useState('')
  const blocked = account?.pending.value || account?.uncertain.value
  const conflict =
    draft?.part &&
    !draft.receipt &&
    (draft.projectRoot !== root || draft.part.entry !== activePath)

  const { selected, chooseProjectPart, busy, error } = usePartPicker({
    binding,
    select(part, projectRoot) {
      const tab = tabs.items
        .peek()
        .find((item) => item.id === tabs.activeId.peek())
      if (
        !account ||
        !management ||
        !tab ||
        tab.id !== tabId ||
        tab.scope !== 'file' ||
        tab.opening !== opening ||
        tab.file !== part.entry ||
        opening.signal.aborted ||
        registry.required(projectSessionService).currentSession.peek() !==
          opening ||
        factory.peek() !== state ||
        account.draft.peek() !== draft ||
        account.pending.peek() ||
        account.uncertain.peek()
      ) {
        setProblem('The model or quote changed. Try again.')
        return
      }
      // Use the current buffer, never a previous snapshot or an already reviewed order.
      const next = {
        part,
        projectRoot,
        fields: conflict || draft?.receipt ? undefined : draft?.fields,
      }
      account.draft.value = next
      void open().catch(() => {
        if (account.draft.peek() === next && draft) account.draft.value = draft
        setProblem('Could not open Manufacture. Try again.')
      })
    },
  })
  async function open() {
    await management?.select(workspace)
  }

  return (
    <div className={styles.area}>
      <div className={styles.make}>
        {!selected ? (
          <span className="text-2">
            Open a KCL or STEP model in Project Files.
          </span>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-1.5">
              <CustomIcon
                name="model"
                className="h-4 w-4 shrink-0 text-2"
                aria-hidden
              />
              <span className="truncate" title={selected}>
                {selected}
              </span>
            </div>
            {blocked ? (
              <span role="status" className="text-xs text-2">
                Check the current Factory job before starting another.
              </span>
            ) : conflict && replace === draft ? (
              <>
                <span className="text-xs">
                  Replace the draft for {draft.part?.source} /{' '}
                  {draft.part?.entry}?
                </span>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() => setReplace(undefined)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={busy || !available}
                    onClick={chooseProjectPart}
                  >
                    {busy ? 'Preparing…' : 'Replace draft'}
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !available}
                onClick={() => {
                  setProblem('')
                  if (!account) {
                    void open().catch(() =>
                      setProblem('Could not open Manufacture. Try again.')
                    )
                  } else if (conflict) setReplace(draft)
                  else chooseProjectPart()
                }}
              >
                {busy ? 'Preparing…' : 'Manufacture your design'}
                <CustomIcon
                  name="arrowRight"
                  className="h-4 w-4 shrink-0"
                  aria-hidden
                />
              </button>
            )}
            {(error || problem) && (
              <span role="alert" className="text-xs">
                {error || problem}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
