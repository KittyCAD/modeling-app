const events = [
  'renderer.tick',
  'connection.created',
  'connection.reconnect',
  'execute.queued',
  'execute.start',
  'execute.end',
  'execute.cleanup',
  'wasm.start',
  'wasm.return',
  'wasm.reject',
  'tree.published',
  'tree.publishStart',
  'glb.start',
  'glb.exported',
  'glb.parsed',
  'glb.exportRejected',
  'glb.settle',
] as const
const labels = [
  'editor',
  'scene',
  'busy',
  'reconnect',
  'success',
  'interrupted',
  'errors',
  'cancelled',
  'cleanup',
  'obsolete',
  'initialize',
  'executionDone',
  'prepare',
  'export',
  'parse',
  'install',
  'empty',
  'loaded',
  'failed',
  'stale',
  'missing-glb',
  'allocation',
  'bounds',
  'syntax',
  'type',
  'other',
  'timeout',
  'connection',
  'unsupported',
  'invalid-data',
] as const
type Label = (typeof labels)[number]
type Event = (typeof events)[number]
interface Fields {
  run?: string
  load?: string
  connection?: string
  generation?: number | null
  currentGeneration?: number | null
  version?: number
  currentVersion?: number
  rows?: number
  bytes?: number
  wasmCapacityBytes?: number
  status?: Label
  stage?: Label
  reason?: Label
}
type Sink = (event: Event, fields: Fields, rendererMs: number) => void
declare global {
  interface Window {
    test062Trace?: Sink
  }
}
export const trace =
  typeof window === 'undefined' ? undefined : window.test062Trace
export const traceId = () => trace && crypto.randomUUID()
export const resultRuns = new WeakMap<object, string>()
let wasmMemory: WeakRef<WebAssembly.Memory> | undefined
export function observeTraceMemory(memory: WebAssembly.Memory) {
  if (trace && memory) wasmMemory = new WeakRef(memory)
}

// Only persist counters, locally generated UUIDs and vocabulary from this file.
export function traceRecord(event: Event, fields: Fields, rendererMs: number) {
  if (!events.includes(event) || !fields || !Number.isFinite(rendererMs)) return
  const safe: Fields = {}
  for (const key of ['run', 'load', 'connection'] as const) {
    const id = fields[key]
    if (
      typeof id === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
    )
      safe[key] = id
  }
  for (const key of ['status', 'reason', 'stage'] as const) {
    const label = fields[key]
    if (label && labels.includes(label)) safe[key] = label
  }
  for (const key of [
    'rows',
    'bytes',
    'wasmCapacityBytes',
    'version',
    'currentVersion',
    'generation',
    'currentGeneration',
  ] as const) {
    const n = fields[key]
    if (typeof n === 'number' && Number.isSafeInteger(n)) safe[key] = n
    else if (
      n === null &&
      (key === 'generation' || key === 'currentGeneration')
    )
      safe[key] = null
  }
  return { event, ...safe, rendererMs }
}

export function errorReason(error: unknown): Label {
  const message = (
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
  ).slice(0, 2048)
  if (/memory|allocat|invalid array length/i.test(message)) return 'allocation'
  if (/bounds|offset|range/i.test(message) || error instanceof RangeError)
    return 'bounds'
  if (/timed? ?out/i.test(message)) return 'timeout'
  if (/websocket|disconnect|connection/i.test(message)) return 'connection'
  if (/unsupported|not supported/i.test(message)) return 'unsupported'
  if (/invalid|malformed/i.test(message)) return 'invalid-data'
  if (error instanceof SyntaxError) return 'syntax'
  if (error instanceof TypeError) return 'type'
  return 'other'
}

export function mark(event: Event, fields: Fields) {
  trace?.(
    event,
    { ...fields, wasmCapacityBytes: wasmMemory?.deref()?.buffer.byteLength },
    Date.now()
  )
}
