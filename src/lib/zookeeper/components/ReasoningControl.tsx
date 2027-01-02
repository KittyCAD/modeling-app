import { createContext, useContext } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { Conversation } from '@src/lib/zookeeper/conversation'

export const ReasoningContext = createContext<
  Conversation['modes'] | undefined
>(undefined)

export function ReasoningControl({ disabled }: { disabled: boolean }) {
  useSignals()
  const modes = useContext(ReasoningContext)
  if (!modes?.selected.value) return null
  return (
    <select
      disabled={disabled}
      aria-label="Reasoning effort"
      className="self-center h-7 min-w-0 rounded-md border-0 bg-transparent px-1 text-xs text-2 hover:bg-3 focus-visible:outline-primary"
      value={modes.selected.value}
      onChange={(e) => {
        modes.preference.value = e.target.value
      }}
    >
      {modes.options.value.map((mode) => (
        <option key={mode.id} value={mode.id} disabled={mode.disabled}>
          {mode.label}
        </option>
      ))}
    </select>
  )
}
