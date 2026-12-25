import { useState, type ComponentProps } from 'react'
import { CommandKclInput } from '@src/components/CommandBar/CommandKclInput'
import { isKclCommandValue } from '@src/lib/commandUtils'

function reverse(value: string) {
  return value.trim() ? `-(${value.trim()})` : value
}

export function ReversibleLengthInput({
  value,
  arg,
  labelAction,
  onChange,
  submittedValue,
  ...props
}: ComponentProps<typeof CommandKclInput>) {
  const initialValue = value.trim()
  const initialAst = isKclCommandValue(submittedValue)
    ? submittedValue.valueAst
    : undefined
  const [reversed, setReversed] = useState(
    initialValue.startsWith('-') &&
      initialAst?.type === 'UnaryExpression' &&
      initialAst.operator === '-'
  )
  const [length, setLength] = useState(
    reversed ? initialValue.slice(1).trim() : value
  )

  return (
    <CommandKclInput
      {...props}
      arg={reversed ? { ...arg, inputToKclValue: reverse } : arg}
      submittedValue={submittedValue}
      value={length}
      labelAction={
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={reversed}
            className="m-0 rounded-sm border border-3 bg-transparent px-2 py-0.5 text-xs aria-pressed:border-primary aria-pressed:text-primary"
            onClick={() => {
              setReversed(!reversed)
              onChange({
                source: 'edit',
                value: reversed ? length : reverse(length),
              })
            }}
          >
            Reverse direction
          </button>
          {labelAction}
        </div>
      }
      onChange={(change) => {
        if (typeof change.value !== 'string') {
          onChange(change)
          return
        }
        if (change.source === 'edit') setLength(change.value)
        onChange({
          ...change,
          value: reversed ? reverse(change.value) : change.value,
        })
      }}
    />
  )
}
