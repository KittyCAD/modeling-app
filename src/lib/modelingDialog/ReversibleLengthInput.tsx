import { useState, type ComponentProps } from 'react'
import { CommandKclInput } from '@src/components/CommandBar/CommandKclInput'
import { roundOffWithUnits } from '@src/lib/utils'
import { isKclCommandValue } from '@src/lib/commandUtils'

function isNegativeLength(text: string) {
  return /^-\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z]*$/i.test(text.trim())
}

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

  // Wait for blur before stripping a typed minus: -5 can still become -5 + x.
  const negativeLiteral = isNegativeLength(length)
  const magnitude = negativeLiteral ? length.trim().slice(1).trim() : length
  const reverseDirection = reversed || negativeLiteral
  const signed = (text: string) =>
    reversed && !isNegativeLength(text) ? reverse(text) : text

  const inputArg = reverseDirection
    ? {
        ...arg,
        inputToKclValue: signed,
        valueSummary: (result: unknown) =>
          isKclCommandValue(result) && result.valueCalculated !== 'NAN'
            ? roundOffWithUnits(result.valueCalculated.replace(/^-/, ''), 4)
            : "Can't calculate",
      }
    : arg

  return (
    <div
      className="contents"
      onBlur={() => {
        if (negativeLiteral) {
          setLength(magnitude)
          setReversed(true)
        }
      }}
    >
      <CommandKclInput
        {...props}
        arg={inputArg}
        submittedValue={submittedValue}
        value={length}
        labelAction={
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={reverseDirection}
              className="m-0 rounded-sm border border-3 bg-transparent px-2 py-0.5 text-xs aria-pressed:border-primary aria-pressed:text-primary"
              onClick={() => {
                setLength(magnitude)
                setReversed(!reverseDirection)
                onChange({
                  source: 'edit',
                  value: reverseDirection ? magnitude : reverse(length),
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
            value: signed(change.value),
          })
        }}
      />
    </div>
  )
}
