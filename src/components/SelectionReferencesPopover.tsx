import { useMemo } from 'react'
import { SelectionReferenceList } from '@src/components/SelectionReferenceList'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { createSelectionReferenceHost } from '@src/hooks/useSelectionReferences'
import { useSingletons } from '@src/lib/boot'

export function SelectionReferencesPopover() {
  const { kclManager } = useSingletons()
  const { context, send } = useModelingContext()
  const host = useMemo(
    () => createSelectionReferenceHost(kclManager),
    [kclManager]
  )
  return (
    <SelectionReferenceList
      host={host}
      wasmPromise={kclManager.wasmInstancePromise}
      selections={context.selectionRanges}
      setSelections={(selection) =>
        send({
          type: 'Set selection',
          data: { selectionType: 'completeSelection', selection },
        })
      }
    />
  )
}
