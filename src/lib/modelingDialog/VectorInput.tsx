import { useSignals } from '@preact/signals-react/runtime'
import { use, useEffect, useRef, useState, type ComponentProps } from 'react'
import { CommandKclInput } from '@src/components/CommandBar/CommandKclInput'
import { toUtf16 } from '@src/lang/errors'
import { parse, resultIsOk } from '@src/lang/wasm'
import { noAutofillInputProps } from '@src/lib/autofill'
import { isErr } from '@src/lib/trap'
import { useCalculateKclExpression } from '@src/lib/useCalculateKclExpression'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

type InputProps = Omit<ComponentProps<typeof CommandKclInput>, 'label'> & {
  label: string
}

const arrayOptions = { allowArrays: true }
const axes = ['X', 'Y', 'Z']

function readCoordinates(value: string, dimensions: number, wasm: ModuleType) {
  if (!value.trim()) return Array<string>(dimensions).fill('')
  const code = `vector = ${value}`
  const parsed = parse(code, wasm)
  if (isErr(parsed) || !resultIsOk(parsed) || parsed.program.body.length !== 1)
    return
  const declaration = parsed.program.body[0]
  if (declaration?.type !== 'VariableDeclaration') return
  const expression = declaration.declaration.init
  if (
    expression.type !== 'ArrayExpression' ||
    expression.elements.length !== dimensions
  )
    return
  return expression.elements.map(({ start, end }) =>
    code.slice(toUtf16(start, code), toUtf16(end, code))
  )
}

export function VectorInput({
  dimensions,
  ...props
}: InputProps & { dimensions: 2 | 3 }) {
  const wasm = use(props.wasmPromise)
  const [coordinates, setCoordinates] = useState(() =>
    readCoordinates(props.value, dimensions, wasm)
  )
  const availableCoordinates =
    coordinates ?? readCoordinates(props.value, dimensions, wasm)
  return (
    <div className="flex flex-col gap-1">
      {coordinates ? (
        <CoordinateInputs
          {...props}
          coordinates={coordinates}
          setCoordinates={setCoordinates}
        />
      ) : (
        <CommandKclInput {...props} vectorDimensions={dimensions} />
      )}
      {availableCoordinates && (
        <button
          type="button"
          className="m-0 self-start rounded-sm border-none bg-transparent px-0 text-xs text-primary hover:underline"
          onClick={() =>
            setCoordinates(coordinates ? undefined : availableCoordinates)
          }
        >
          {coordinates ? 'Use KCL expression' : 'Use coordinate inputs'}
        </button>
      )}
    </div>
  )
}

function CoordinateInputs({
  coordinates,
  setCoordinates,
  label,
  labelAction,
  description,
  autoFocus,
  isRequired = true,
  kclManager,
  selectionRanges,
  onChange,
  onValidationChange,
}: InputProps & {
  coordinates: string[]
  setCoordinates: (values: string[]) => void
}) {
  useSignals()
  const isEmpty = coordinates.every((value) => !value.trim())
  const isComplete = coordinates.every((value) => value.trim())
  const { calcResult, isExecuting, valueNode } = useCalculateKclExpression({
    value: isComplete ? `[${coordinates.join(', ')}]` : '',
    selectionRanges,
    rustContext: kclManager.rustContext,
    code: kclManager.codeSignal.value,
    ast: kclManager.astSignal.value,
    variables: kclManager.variablesSignal.value,
    options: arrayOptions,
  })
  const reportValidity = useRef(onValidationChange)
  const hasExtraCoordinates =
    valueNode?.type === 'ArrayExpression' &&
    valueNode.elements.length !== coordinates.length
  const canSubmit = isEmpty
    ? !isRequired
    : isComplete && !hasExtraCoordinates && calcResult !== 'NAN'
  useEffect(() => {
    reportValidity.current = onValidationChange
  }, [onValidationChange])
  useEffect(() => {
    reportValidity.current({ canSubmit, isChecking: isExecuting })
  }, [canSubmit, isExecuting])

  return (
    <div role="group" aria-label={label} className="flex w-full flex-col gap-1">
      <div className="flex items-center justify-between gap-1">
        <span className="capitalize">
          {label}
          {isRequired && ' *'}
        </span>
        {labelAction}
      </div>
      <div className="flex gap-2">
        {coordinates.map((coordinate, index) => (
          <label
            key={axes[index]}
            className="flex min-w-0 flex-1 items-center gap-1"
          >
            {axes[index]}
            <input
              {...noAutofillInputProps}
              aria-label={`${label} ${axes[index]}`}
              className="w-full min-w-0 rounded-sm border border-3 bg-transparent px-1 py-1"
              value={coordinate}
              autoFocus={autoFocus && index === 0}
              onChange={(event) => {
                const next = coordinates.map((value, i) =>
                  i === index ? event.target.value : value
                )
                setCoordinates(next)
                const empty = next.every((value) => !value.trim())
                onValidationChange({
                  canSubmit: empty && !isRequired,
                  isChecking: false,
                })
                onChange({
                  source: 'edit',
                  value: empty ? '' : `[${next.join(', ')}]`,
                })
              }}
            />
          </label>
        ))}
      </div>
      {!isEmpty && (
        <span aria-live="polite">
          {!isComplete
            ? 'Enter all coordinates.'
            : isExecuting
              ? 'Calculating...'
              : hasExtraCoordinates
                ? 'Enter one value per coordinate.'
                : calcResult === 'NAN'
                  ? "Can't calculate"
                  : calcResult}
        </span>
      )}
      {description}
    </div>
  )
}
