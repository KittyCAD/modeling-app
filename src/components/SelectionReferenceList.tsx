import toast from 'react-hot-toast'

import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import {
  useSelectionReferences,
  type SelectionReferenceHost,
} from '@src/hooks/useSelectionReferences'
import {
  getUnresolvedEnginePrimitiveSelections,
  isEnginePrimitiveSelection,
  selectionMatchesReference,
  removeEnginePrimitiveSelectionFromSelections,
  removeReferenceFromSelections,
} from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { reportRejection } from '@src/lib/trap'

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    toast.success('Copied KCL reference.')
  } catch {
    toast.error('Failed to copy KCL reference.')
  }
}

export function SelectionReferenceList({
  host,
  wasmPromise,
  selections,
  setSelections,
}: {
  host: SelectionReferenceHost
  wasmPromise: Promise<ModuleType>
  selections: Selections
  setSelections: (selections: Selections) => void
}) {
  const state = useSelectionReferences({
    kclManager: host,
    wasmPromise,
    selectionRanges: selections,
  })

  if (state.status === 'loading') {
    return (
      <div className="p-2 text-xs text-chalkboard-70 dark:text-chalkboard-30">
        Resolving selection references...
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div className="p-2 text-xs text-destroy-80 dark:text-destroy-40">
        {state.message}
      </div>
    )
  }

  const enginePrimitives = selections.otherSelections.filter(
    isEnginePrimitiveSelection
  )
  const unresolvedEnginePrimitives =
    state.status === 'ready'
      ? getUnresolvedEnginePrimitiveSelections(
          enginePrimitives,
          state.references
        )
      : []

  const unresolvedGraphPrimitives = selections.graphSelections.flatMap(
    (selection) => {
      const type = selection.entityRef?.type
      if (
        (type !== 'edge' && type !== 'face') ||
        state.references.some((reference) =>
          selectionMatchesReference(selection, reference)
        )
      ) {
        return []
      }
      return [{ selection, type }]
    }
  )

  if (
    state.references.length === 0 &&
    unresolvedEnginePrimitives.length === 0 &&
    unresolvedGraphPrimitives.length === 0
  ) {
    return (
      <div className="p-2 text-xs text-chalkboard-70 dark:text-chalkboard-30">
        No selection references for the current selection.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1 p-1 divide-y divide-chalkboard-30 dark:divide-chalkboard-80">
      {state.references.map((reference) => (
        <div
          key={reference.id}
          className="grid grid-cols-[minmax(0,1fr),auto,auto] items-center gap-2 rounded-sm px-2 py-1 text-xs"
        >
          <span className="truncate text-chalkboard-80 dark:text-chalkboard-30">
            {reference.label}
          </span>
          <button
            type="button"
            className="relative rounded-sm p-0.5 text-2 border-none dark:border-none hover:bg-2 focus:bg-2"
            aria-label={`Copy ${reference.label} KCL reference`}
            onClick={() => {
              copyCode(reference.code).catch(reportRejection)
            }}
          >
            <CustomIcon name="clipboard" className="h-4 w-4" />
            <Tooltip
              position="left"
              contentClassName="max-w-72 text-xs text-left"
            >
              <div className="mb-1">Copy KCL reference</div>
              <code className="block whitespace-pre-wrap break-words font-mono">
                {reference.code}
              </code>
            </Tooltip>
          </button>
          <button
            type="button"
            className="relative p-0.5 rounded-sm text-2 hover:bg-destroy-80 focus:bg-destroy-80 !border-none"
            aria-label={`Remove ${reference.label} from selection`}
            onClick={() =>
              setSelections(
                removeReferenceFromSelections(selections, reference)
              )
            }
          >
            <CustomIcon name="close" className="h-4 w-4" />
            <Tooltip
              position="left"
              contentClassName="max-w-64 text-xs text-left"
            >
              Remove this item from the selection.
            </Tooltip>
          </button>
        </div>
      ))}
      {unresolvedGraphPrimitives.map(({ selection, type }) => (
        <div
          key={selections.graphSelections.indexOf(selection)}
          className="rounded-sm px-2 py-1 text-xs"
        >
          {type === 'edge' ? 'Edge' : 'Face'}
          <span className="ml-2 text-chalkboard-70 dark:text-chalkboard-30">
            No copyable reference
          </span>
        </div>
      ))}
      {unresolvedEnginePrimitives.map((selection) => (
        <div
          key={`unresolved:${selection.primitiveType}:${selection.entityId}`}
          className="grid grid-cols-[minmax(0,1fr),auto] items-center gap-2 rounded-sm px-2 py-1 text-xs"
        >
          <span className="truncate text-destroy-80 dark:text-destroy-40">
            Unresolved {selection.primitiveType}
          </span>
          <button
            type="button"
            className="relative p-0.5 rounded-sm text-2 hover:bg-destroy-80 focus:bg-destroy-80 !border-none"
            aria-label={`Remove unresolved ${selection.primitiveType} from selection`}
            onClick={() =>
              setSelections(
                removeEnginePrimitiveSelectionFromSelections(
                  selections,
                  selection
                )
              )
            }
          >
            <CustomIcon name="close" className="h-4 w-4" />
            <Tooltip
              position="left"
              contentClassName="max-w-64 text-xs text-left"
            >
              Remove this unresolved item from the selection.
            </Tooltip>
          </button>
        </div>
      ))}
    </div>
  )
}
