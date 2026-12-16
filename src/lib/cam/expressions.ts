import { signal } from '@preact/signals-core'
import type { KclExpressionInputContext } from '@src/components/CommandBar/CommandKclInput'
import { assertParse, type KclValueView } from '@src/lang/wasm'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import { openOfflineExpressions } from '@src/lib/kcl/scene/open'
import { baseUnitToMm } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { FacingSettings } from '@src/lib/cam/facing'

/** One dialog sees the exact snapshot that produced the displayed model.
 * A STEP file has no KCL source. Its private runtime only evaluates mock
 * expressions and never starts the connection manager. */
export async function openFacingExpressions(
  wasmPromise: Promise<ModuleType>,
  settings: SettingsRegistryService,
  model?: KclRuntime
) {
  const wasm = await wasmPromise
  const runtime = model ?? (await openOfflineExpressions(wasmPromise, settings))
  const snapshot = runtime.sources.peek()
  const code = snapshot?.files.get(snapshot.src)
  const ast = runtime.ast.peek() ?? assertParse('', wasm)
  const context: KclExpressionInputContext = {
    ast,
    astSignal: signal(ast),
    codeSignal: signal(code ? new TextDecoder().decode(code) : ''),
    variablesSignal: signal(runtime.state.peek().variables),
    rustContext: runtime.expressions,
  }
  return {
    context,
    dispose: () => (model ? Promise.resolve() : runtime.dispose()),
  }
}

function scalar(value: KclValueView | undefined) {
  if (value?.type !== 'Number' || !Number.isFinite(value.value)) return
  if (value.ty.type === 'Known' && value.ty.value.type !== 'Count') return
  return value.value
}

export function facingSettings(
  direction: KclValueView,
  diameter: KclValueView,
  stepover: KclValueView
): FacingSettings | Error {
  const xyz =
    direction.type === 'HomArray' || direction.type === 'Tuple'
      ? direction.value.map(scalar)
      : []
  const [x, y, z] = xyz
  if (xyz.length !== 3 || x === undefined || y === undefined || z === undefined)
    return new Error(
      'Enter three unitless direction components, such as [0, 1, 0].'
    )
  const width =
    diameter.type === 'Number' &&
    diameter.ty.type === 'Known' &&
    diameter.ty.value.type === 'Length'
      ? diameter.value * baseUnitToMm(diameter.ty.value.value)
      : scalar(diameter)
  if (width === undefined || !Number.isFinite(width) || width <= 0)
    return new Error('Diameter must be a positive length.')
  const percent = scalar(stepover)
  if (percent === undefined || !(percent > 0 && percent <= 100))
    return new Error('Stepover must be a percentage above 0 and at most 100.')
  return { direction: [x, y, z], diameter: width, stepover: percent / 100 }
}
