import { signal, computed, effect } from '@preact/signals-core'
import type { Analyze } from '@src/lib/kcl/dfm/analysis'
import type { Inspection, Pattern } from '@src/lib/kcl/dfm/protocol'

export function selectedFaces(
  inspection: Inspection,
  ids: ReadonlySet<number>
) {
  return new Set(
    inspection.holes.filter((h) => ids.has(h.id)).flatMap((h) => h.faces)
  )
}

/** A body or pattern change reuses the captured file, even after a KCL edit. */
export function createInspection(
  analyze: Analyze,
  load: (signal: AbortSignal) => Promise<Uint8Array | Error>,
  revision: () => unknown,
  autoRender?: () => boolean
) {
  const result = signal<Inspection>()
  const error = signal<string>()
  const busy = signal(false)
  const pattern = signal<Pattern>('through')
  const selected = signal<ReadonlySet<number>>(new Set())
  const opacity = signal(0.25)
  const surroundings = signal(true)
  const captured = signal<{ bytes: Uint8Array; revision: unknown }>()
  const stale = computed(
    () => !!captured.value && captured.value.revision !== revision()
  )
  let active: AbortController | undefined
  let disposed = false
  let pending: ReturnType<typeof setTimeout> | undefined
  async function run(index: number, next: Pattern, reload: boolean) {
    if (disposed) return
    if (reload) clearTimeout(pending)
    active?.abort()
    active = new AbortController()
    const { signal } = active
    busy.value = true
    error.value = undefined
    try {
      const previous = captured.peek()
      const input =
        reload || !previous
          ? { revision: revision(), bytes: await load(signal) }
          : previous
      if (signal.aborted) return
      if (input.bytes instanceof Error) {
        error.value = input.bytes.message
        return
      }
      const response = await analyze(input.bytes, index, next, signal)
      if (signal.aborted) return
      if (!response.ok) {
        error.value = response.error
        return
      }
      captured.value = { revision: input.revision, bytes: input.bytes }
      pattern.value = next
      selected.value = new Set(response.result.holes.map((h) => h.id))
      result.value = response.result
    } catch (cause) {
      if (!signal.aborted)
        error.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (!signal.aborted) busy.value = false
    }
  }
  const reload = () => run(0, pattern.peek(), true)
  const stop =
    autoRender &&
    effect(() => {
      if (!autoRender()) return
      const current = revision()
      if (captured.peek()?.revision === current) return
      pending = setTimeout(() => void reload(), 750)
      return () => clearTimeout(pending)
    })
  return {
    result,
    error,
    busy,
    pattern,
    selected,
    opacity,
    surroundings,
    stale,
    reload,
    body: (index: number) => run(index, pattern.peek(), false),
    detect: (next: Pattern) => run(result.peek()?.index ?? 0, next, false),
    dispose: () => {
      disposed = true
      stop?.()
      active?.abort()
      captured.value = undefined
      result.value = undefined
    },
  }
}
export type Inspector = ReturnType<typeof createInspection>
