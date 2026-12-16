import { signal } from '@preact/signals-core'

export interface PassSettings {
  diameter: number
  stepover: number
}
export interface Move {
  kind: 'rapid' | 'line' | 'cw' | 'ccw'
  x: number
  y: number
}
export type Planner = (
  width: number,
  height: number,
  settings: PassSettings
) => Move[] | Error

/** The independent WASM module owns the buffer until its next call.
 * Each record holds three f64 values: movement code and local X/Y in mm. */
export async function loadPlanner(
  bytes: ArrayBuffer
): Promise<Planner | Error> {
  try {
    const { instance } = await WebAssembly.instantiate(bytes, {})
    const { memory, facing_v1: facing, moves_v1: moves } = instance.exports
    if (
      !(memory instanceof WebAssembly.Memory) ||
      typeof facing !== 'function' ||
      typeof moves !== 'function'
    )
      return new Error('The planner does not implement facing_v1.')
    return (width, height, { diameter, stepover }) => {
      if (
        ![width, height, diameter, stepover].every(
          (v) => Number.isFinite(v) && v > 0
        ) ||
        stepover > 1
      )
        return new Error(
          'Enter a positive diameter and a stepover above 0% and at most 100%.'
        )
      if (width / (diameter * stepover) > 2000)
        return new Error(
          'Increase diameter or stepover to preview fewer passes.'
        )
      try {
        const count = facing(width, height, diameter, stepover)
        if (!Number.isSafeInteger(count) || count < 2 || count > 4010)
          return new Error('Invalid move count from CAM planner.')
        const values = new Float64Array(memory.buffer, moves(), count * 3)
        const result: Move[] = []
        const kinds = ['rapid', 'line', 'cw', 'ccw'] as const
        for (let i = 0; i < values.length; i += 3) {
          const kind = kinds[values[i]],
            x = values[i + 1],
            y = values[i + 2]
          if (
            !kind ||
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            (i === 0) !== (kind === 'rapid')
          )
            return new Error('Invalid CAM motion data.')
          result.push({ kind, x, y })
        }
        return result
      } catch {
        return new Error('The CAM planner failed to generate passes.')
      }
    }
  } catch {
    return new Error('Could not open this WASM planner.')
  }
}

async function fetchPlanner(signal: AbortSignal): Promise<Planner | Error> {
  try {
    if (!import.meta.env.DEV)
      return new Error(
        'The private CAM planner is only available in development.'
      )
    const response = await fetch('/__cam/facing_v1.wasm', {
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      signal,
    })
    if (!response.ok)
      return new Error(
        'CAM planner unavailable. Check the local build or ZDS_CAM_PLANNER.'
      )
    return await loadPlanner(await response.arrayBuffer())
  } catch {
    return new Error('Unable to fetch the CAM planner.')
  }
}

// A failed rebuild leaves the previous planner usable in every open view.
export function createPlannerStore() {
  const planner = signal<Planner>()
  const loading = signal(false)
  const loadError = signal<Error>()
  let pending: AbortController | undefined

  async function load() {
    pending?.abort()
    const request = new AbortController()
    pending = request
    loading.value = true
    loadError.value = undefined
    const next = await fetchPlanner(request.signal)
    if (request.signal.aborted) return
    pending = undefined
    loading.value = false
    if (next instanceof Error) {
      loadError.value = planner.peek()
        ? new Error(next.message + ' Still using the previous build.')
        : next
      return
    }
    planner.value = next
  }
  return {
    planner,
    loading,
    loadError,
    load,
    dispose() {
      pending?.abort()
    },
  }
}
