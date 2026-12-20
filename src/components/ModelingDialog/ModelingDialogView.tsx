import type { ReactNode } from 'react'
import type { DialogField } from '@src/components/ModelingDialog/arguments'
/** Preserve the standard field spacing, scrolling, and Advanced section in every Form host. */
export function ModelingDialogFields({
  fields,
  renderFields,
  initializing = false,
}: {
  fields: DialogField[]
  initializing?: boolean
  renderFields: (fields: DialogField[]) => ReactNode
}) {
  const advanced = fields.filter(({ arg }) => arg.dialog?.advanced)
  return (
    <div className="flex w-full min-w-0 min-h-0 flex-col gap-3 overflow-y-auto p-3">
      {initializing ? (
        <p>Loading arguments...</p>
      ) : (
        renderFields(fields.filter(({ arg }) => !arg.dialog?.advanced))
      )}
      {!initializing && advanced.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1">Advanced</summary>
          <div className="flex flex-col gap-3 pt-2">
            {renderFields(advanced)}
          </div>
        </details>
      )}
    </div>
  )
}
