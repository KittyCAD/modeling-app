import type { Node } from '@rust/kcl-lib/bindings/Node'
import { findUniqueName } from '@src/lang/create'
import type { PrevVariable } from '@src/lang/queryAst'
import { findAllPreviousVariables } from '@src/lang/queryAst'
import { getSafeInsertIndex } from '@src/lang/queryAst/getSafeInsertIndex'
import type { Expr, Program, SourceRange, VariableMap } from '@src/lang/wasm'
import { getCalculatedKclExpressionValue } from '@src/lib/kclHelpers'
import type { KclExpressionRuntime } from '@src/lib/kclHelpers'
import { getInVariableCase } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'

const isValidVariableName = (name: string) =>
  /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)

/**
 * Given a value and a possible variablename,
 * return helpers for calculating the value and inserting it into the code
 * as well as information about the variables that are available
 */
export function useCalculateKclExpression({
  value,
  initialVariableName: valueName = '',
  sourceRange,
  selectionRanges,
  rustContext,
  code,
  ast,
  variables,
  options,
  debounceMs = rustContext.usesEngineKclExecution ? 150 : 0,
}: {
  value: string
  initialVariableName?: string
  sourceRange?: SourceRange
  selectionRanges: Selections
  rustContext: KclExpressionRuntime
  code: string
  ast: Node<Program>
  variables: VariableMap
  debounceMs?: number
  options?: { allowArrays?: boolean; allowStringArrays?: boolean }
}): {
  inputRef: React.RefObject<HTMLInputElement | null>
  setInputRef: React.RefCallback<HTMLInputElement>
  valueNode: Expr | null
  calcResult: string
  prevVariables: PrevVariable<unknown>[]
  newVariableName: string
  isNewVariableNameUnique: boolean
  newVariableInsertIndex: number
  setNewVariableName: (a: string) => void
  isExecuting: boolean
  flushCalculation: () => void
} {
  // Executing the mini AST to calculate the expression value
  // is asynchronous. Use this state variable to track if execution
  // has completed
  const [isExecuting, setIsExecuting] = useState(false)
  // If there is no selection, use the end of the code
  // so all variables are available
  const selectionRange: SourceRange | undefined =
    selectionRanges.graphSelections[0]?.codeRef?.range
  // If there is no selection, use the end of the code
  // If we don't memoize this, we risk an infinite set/read state loop
  const endingSourceRange = useMemo((): SourceRange => {
    const r = sourceRange || selectionRange || [code.length, code.length, 0]
    return r.length === 3 ? r : [r[0] ?? 0, r[1] ?? 0, 0]
  }, [code, selectionRange, sourceRange])
  const inputRef = useRef<HTMLInputElement>(null)
  const setInputRef = useCallback((element: HTMLInputElement | null) => {
    inputRef.current = element
    if (!element) return
    // Dialog portals can mount after the hook's initial effect. Focus/select
    // only when the actual input commits, before the focus trap initializes.
    element.focus()
    element.setSelectionRange(0, element.value.length)
  }, [])
  const wasmInstance = use(rustContext.wasmInstancePromise)
  // Calculate against the actual scope on the first render, rather than
  // evaluating once with an empty scope and again after an effect fills it.
  const availableVarInfo = useMemo(
    () =>
      findAllPreviousVariables(ast, variables, endingSourceRange, wasmInstance),
    [ast, variables, endingSourceRange, wasmInstance]
  )
  const [insertIndex, setInsertIndex] = useState(0)
  const [valueNode, setValueNode] = useState<Expr | null>(null)
  const [calcResult, setCalcResult] = useState('NAN')
  const [newVariableName, _setNewVariableName] = useState('')
  const [isNewVariableNameUnique, setIsNewVariableNameUnique] = useState(true)

  const setNewVariableName = useCallback(
    (value: string) => {
      const camelCaseValue = value ? getInVariableCase(value) : ''
      _setNewVariableName(camelCaseValue || '')
    },
    [_setNewVariableName]
  )

  useEffect(() => {
    setNewVariableName(findUniqueName(ast, valueName))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  useEffect(() => {
    if (
      variables[newVariableName] ||
      newVariableName === '' ||
      !isValidVariableName(newVariableName)
    ) {
      setIsNewVariableNameUnique(false)
    } else {
      setIsNewVariableNameUnique(true)
    }
  }, [variables, newVariableName])

  const calculationInput = useMemo(
    () => ({ value, availableVarInfo, code, rustContext, options, ast }),
    [value, availableVarInfo, code, rustContext, options, ast]
  )
  const [completedCalculationInput, setCompletedCalculationInput] =
    useState<typeof calculationInput>()

  const inFlight = useRef<Promise<void> | undefined>(undefined)
  const flushPending = useRef<(() => void) | undefined>(undefined)
  const flushCalculation = useCallback(() => {
    flushPending.current?.()
  }, [])

  useEffect(() => {
    let isCancelled = false
    const execAstAndSetResult = async () => {
      const result = await getCalculatedKclExpressionValue(
        value,
        rustContext,
        options
      )
      if (isCancelled) {
        return
      }

      setIsExecuting(false)
      setCompletedCalculationInput(calculationInput)
      if (result instanceof Error || 'errors' in result || !result.astNode) {
        setCalcResult('NAN')
        setValueNode(null)
        return
      }
      const newInsertIndex = getSafeInsertIndex(result.astNode, ast)
      setInsertIndex(newInsertIndex)
      setCalcResult(result?.valueAsString || 'NAN')
      if (result?.astNode) setValueNode(result.astNode)
    }
    if (!value) {
      return
    }
    setIsExecuting(true)
    const calculate = () =>
      execAstAndSetResult().catch(() => {
        if (isCancelled) return
        setCalcResult('NAN')
        setIsExecuting(false)
        setValueNode(null)
        setCompletedCalculationInput(calculationInput)
      })

    if (!debounceMs) {
      void calculate()
      return () => {
        isCancelled = true
      }
    }

    let started = false
    const start = () => {
      if (started) return
      started = true
      clearTimeout(timer)
      const run = () => {
        if (isCancelled) return
        const request = calculate()
        inFlight.current = request
        void request.then(() => {
          if (inFlight.current === request) inFlight.current = undefined
          if (flushPending.current === start) flushPending.current = undefined
        })
      }
      if (inFlight.current) void inFlight.current.then(run)
      else run()
    }
    const timer = setTimeout(start, debounceMs)
    flushPending.current = start
    return () => {
      isCancelled = true
      clearTimeout(timer)
      if (flushPending.current === start) flushPending.current = undefined
    }
  }, [value, rustContext, options, ast, calculationInput, debounceMs])

  // A render for new input must not expose the previous expression's AST,
  // even before the calculation effect has started.
  const hasCurrentResult = completedCalculationInput === calculationInput

  return {
    valueNode: hasCurrentResult ? valueNode : null,
    calcResult: hasCurrentResult ? calcResult : 'NAN',
    prevVariables: availableVarInfo.variables,
    newVariableInsertIndex: insertIndex,
    newVariableName,
    isNewVariableNameUnique,
    setNewVariableName,
    inputRef,
    setInputRef,
    flushCalculation,
    isExecuting: Boolean(value) && (!hasCurrentResult || isExecuting),
  }
}
