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
      return new Error('Choose a CAM planner with the facing_v1 interface.')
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

// Installed modules stay in origin-private storage, outside project synchronization.
export function createPlannerStore() {
  const planner = signal<Planner | Error | undefined>(undefined)
  const filename = 'cam-facing-v1.wasm'
  let generation = 0
  async function load(file?: File) {
    const request = ++generation
    try {
      let selected = file
      if (!selected) {
        if (!navigator.storage?.getDirectory) return
        const root = await navigator.storage.getDirectory()
        const handle = await root.getFileHandle(filename)
        selected = await handle.getFile()
      }
      const bytes = await selected.arrayBuffer()
      const next = await loadPlanner(bytes)
      if (request !== generation) return
      planner.value = next
      if (!file || next instanceof Error || !navigator.storage?.getDirectory)
        return
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle(filename, { create: true })
      const writer = await handle.createWritable()
      if (request !== generation) return writer.abort()
      await writer.write(bytes)
      if (request !== generation) return writer.abort()
      await writer.close()
    } catch {
      if (file && request === generation && !planner.peek())
        planner.value = new Error('Unable to read the planner file.')
    }
  }
  return {
    planner,
    load,
    dispose() {
      generation++
    },
  }
}
