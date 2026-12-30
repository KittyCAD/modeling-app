import type { Expr } from '@rust/kcl-lib/bindings/FrontendApi'
import { toUtf16 } from '@src/lang/errors'
import { evaluateExpression } from '@src/lang/executeAstMock'
import { forceSuffix } from '@src/lang/util'
import {
  type KclValueView,
  type SourceRange,
  formatNumberValue,
  parse,
  resultIsOk,
} from '@src/lang/wasm'
import type { KclChoiceType, KclExpression } from '@src/lib/commandTypes'
import type RustContext from '@src/lib/rustContext'
import { err } from '@src/lib/trap'
import type { Vector2 } from 'three'

export const DUMMY_VARIABLE_NAME = '__result__'

/** Command input evaluation needs model memory and WASM, not ownership of the modeling runtime. */
export type KclExpressionRuntime = Pick<
  RustContext,
  | 'wasmInstancePromise'
  | 'evaluateExpression'
  | 'waitForAllEngineModelingCommands'
>

export type KclExpressionOptions = {
  choiceType?: KclChoiceType
  allowBooleans?: boolean
  allowArrays?: boolean
  allowStringArrays?: boolean
  explicitAngleUnits?: boolean
}

// Type guard for number value items
type KclNumber<T = KclValueView> = T extends { type: 'Number' } ? T : never
function isNumberValueItem(item: KclValueView): item is KclNumber {
  return item.type === 'Number'
}

type KclString<T = KclValueView> = T extends { type: 'String' } ? T : never
function isStringValueItem(item: KclValueView): item is KclString {
  return item.type === 'String'
}

function choiceValue(choice: KclChoiceType, result: KclValueView | undefined) {
  if (choice === 'boolean')
    return result?.type === 'Bool' ? String(result.value) : 'NAN'
  if (result?.type !== 'String') return 'NAN'
  const value = result.value
  if (choice === 'color') return /^#[0-9a-f]{6}$/i.test(value) ? value : 'NAN'
  return (
    choice.find((key) => key === value || key.toLowerCase() === value) ?? 'NAN'
  )
}

/**
 * Calculate the value of the KCL expression,
 * given the value and the variables that are available in memory.
 * @param value - KCL expression to evaluate
 * @param allowArrays - Allow array values in result
 * @returns AST node and formatted value, or error
 */
export async function getCalculatedKclExpressionValue(
  value: string,
  rustContext: KclExpressionRuntime,
  options?: KclExpressionOptions
) {
  // Create a one-line program that assigns the value to a variable
  const dummyProgramCode = `${DUMMY_VARIABLE_NAME} = ${value}`
  const wasmInstance = await rustContext.wasmInstancePromise
  const pResult = parse(dummyProgramCode, wasmInstance)
  if (err(pResult) || !resultIsOk(pResult)) return pResult
  const ast = pResult.program

  // Evaluate the input using the current model's settings and variables.
  const { execState } = await evaluateExpression({
    ast,
    rustContext,
  })

  // Find the variable declaration for the result
  const resultDeclaration = ast.body.find(
    (a) =>
      a.type === 'VariableDeclaration' &&
      a.declaration.id?.name === DUMMY_VARIABLE_NAME
  )
  const variableDeclaratorAstNode =
    resultDeclaration?.type === 'VariableDeclaration' &&
    resultDeclaration?.declaration.init
  const varValue = execState.variables[DUMMY_VARIABLE_NAME]

  if (options?.choiceType) {
    return {
      astNode: variableDeclaratorAstNode,
      valueAsString: choiceValue(options.choiceType, varValue),
    }
  }

  if (
    options?.explicitAngleUnits &&
    varValue?.type === 'Number' &&
    varValue.ty.type === 'Default' &&
    variableDeclaratorAstNode
  ) {
    const unit = varValue.ty.value.angle === 'radians' ? 'rad' : 'deg'
    const node = variableDeclaratorAstNode
    const literal =
      node.type === 'UnaryExpression' && node.operator === '-'
        ? node.argument
        : node
    const explicitValue =
      literal.type === 'Literal' &&
      typeof literal.value === 'object' &&
      literal.value.suffix === 'None'
        ? `${node.type === 'UnaryExpression' ? '-' : ''}${literal.raw}${unit}`
        : `(${value}) * 1${unit}`
    const parsed = parse(
      `${DUMMY_VARIABLE_NAME} = ${explicitValue}`,
      wasmInstance
    )
    if (err(parsed) || !resultIsOk(parsed)) return parsed
    const declaration = parsed.program.body[0]
    if (declaration?.type !== 'VariableDeclaration') {
      return new Error('Could not apply the angle unit')
    }
    return {
      astNode: declaration.declaration.init,
      valueAsString: `${varValue.value}${unit}`,
    }
  }

  // Handle array values when allowArrays is true
  if (
    options?.allowArrays &&
    varValue &&
    (varValue.type === 'Tuple' || varValue.type === 'HomArray')
  ) {
    // Reject empty arrays as they're not useful for geometric operations
    if (varValue.value.length === 0) {
      const valueAsString = 'NAN'
      return {
        astNode: variableDeclaratorAstNode,
        valueAsString,
      }
    }

    const allElementsAreNumbers = varValue.value.every(isNumberValueItem)
    const allElementsAreStrings = varValue.value.every(isStringValueItem)

    if (!allElementsAreNumbers && !options.allowStringArrays) {
      const valueAsString = 'NAN'
      return {
        astNode: variableDeclaratorAstNode,
        valueAsString,
      }
    }

    if (!allElementsAreNumbers && !allElementsAreStrings) {
      const valueAsString = 'NAN'
      return {
        astNode: variableDeclaratorAstNode,
        valueAsString,
      }
    }

    const arrayValues = varValue.value.map((item: KclValueView) => {
      if (isStringValueItem(item)) {
        return JSON.stringify(item.value)
      } else if (isNumberValueItem(item)) {
        const formatted = formatNumberValue(item.value, item.ty, wasmInstance)
        if (!err(formatted)) {
          return formatted
        }
        return String(item.value)
      }
      return String(item)
    })

    const valueAsString = `[${arrayValues.join(', ')}]`

    return {
      astNode: variableDeclaratorAstNode,
      valueAsString,
    }
  }

  // If the value is a number, attempt to format it with units.
  const resultValueWithUnits = (() => {
    if (!varValue || varValue.type !== 'Number') {
      return undefined
    }
    const formatted = formatNumberValue(
      varValue.value,
      varValue.ty,
      wasmInstance
    )
    if (err(formatted)) return undefined
    return formatted
  })()
  // Prefer the formatted value with units.  Fallback to the raw value.
  const resultRawValue =
    varValue && 'value' in varValue ? varValue.value : undefined
  const valueAsString = resultValueWithUnits
    ? resultValueWithUnits
    : typeof resultRawValue === 'number' ||
        (options?.allowBooleans && typeof resultRawValue === 'boolean')
      ? String(resultRawValue)
      : 'NAN'

  return {
    astNode: variableDeclaratorAstNode,
    valueAsString,
  }
}

export async function stringToKclExpression(
  value: string,
  providedRustContext: KclExpressionRuntime,
  options?: KclExpressionOptions
) {
  const calculatedResult = await getCalculatedKclExpressionValue(
    value,
    providedRustContext,
    options
  )
  if (err(calculatedResult) || 'errors' in calculatedResult) {
    return calculatedResult
  } else if (!calculatedResult.astNode) {
    return new Error('Failed to calculate KCL expression')
  }
  return {
    valueAst: calculatedResult.astNode,
    valueCalculated: calculatedResult.valueAsString,
    valueText: value,
  } satisfies KclExpression
}

export function getStringValue(code: string, range: SourceRange): string {
  return code
    .slice(...range.map((r) => toUtf16(r, code)))
    .replaceAll(`'`, ``)
    .replaceAll(`"`, ``)
}

/**
 * Helper function to apply a drag vector to a Point2D Expr.
 * Returns a new Expr with the vector applied.
 */
export function applyVectorToPoint2D(
  point: { x: Expr; y: Expr },
  vector: Vector2
): { x: Expr; y: Expr } {
  const xValue = extractNumericValue(point.x)
  const yValue = extractNumericValue(point.y)

  if (!xValue || !yValue) {
    // If we can't extract values, return original
    return point
  }

  return {
    x: {
      type: 'Var',
      value: xValue.value + vector.x,
      units: forceSuffix(xValue.units),
    },
    y: {
      type: 'Var',
      value: yValue.value + vector.y,
      units: forceSuffix(yValue.units),
    },
  }
}

/**
 * Helper function to extract numeric value from an Expr.
 * Returns the value and units, or null if the Expr doesn't contain a numeric value.
 */
function extractNumericValue(
  expr: Expr
): { value: number; units: string } | null {
  if (expr.type === 'Number' || expr.type === 'Var') {
    return {
      value: expr.value,
      units: expr.units,
    }
  }
  return null
}

/**
 * Checks if an Expr has a numeric value (is a Number or Var type).
 * Returns true if the Expr contains a numeric value, false otherwise.
 * This is a type predicate that narrows the type for TypeScript.
 */
export function hasNumericValue(
  expr: Expr
): expr is Extract<Expr, { type: 'Number' | 'Var' }> {
  return expr.type === 'Number' || expr.type === 'Var'
}

/**
 * Extracts the numeric value from an Expr (Number or Var type).
 * Returns the value if the Expr is a Number or Var, otherwise returns the default value (0).
 */
export function getNumericValue(expr: Expr, defaultValue = 0): number {
  if (expr.type === 'Number' || expr.type === 'Var') {
    return expr.value
  }
  return defaultValue
}
