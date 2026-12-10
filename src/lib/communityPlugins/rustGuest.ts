const MAX_MESSAGE_BYTES = 256 * 1024
export const MAX_RUST_PLUGIN_BYTES = 1024 * 1024

function hasDefinedMemory(bytes: Uint8Array<ArrayBuffer>): boolean {
  let offset = 8
  function unsigned() {
    let value = 0
    let factor = 1
    let byte: number
    do {
      byte = bytes[offset++]
      value += (byte & 0x7f) * factor
      factor *= 128
    } while (byte & 0x80)
    return value
  }
  while (offset < bytes.length) {
    const id = bytes[offset++]
    const length = unsigned()
    const next = offset + length
    if (id === 5 && unsigned() !== 0) return true
    offset = next
  }
  return false
}

/** Runs in the plugin worker. The only imported resource is bounded linear memory. */
export async function createRustGuest(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length > MAX_RUST_PLUGIN_BYTES)
    return new Error('Rust plugin build exceeds 1 MB.')
  const module = await WebAssembly.compile(bytes)
  const imports = WebAssembly.Module.imports(module)
  if (
    imports.length !== 1 ||
    imports[0].kind !== 'memory' ||
    imports[0].module !== 'env' ||
    imports[0].name !== 'memory' ||
    hasDefinedMemory(bytes)
  )
    return new Error('Rust plugins must import only env.memory.')
  const memory = new WebAssembly.Memory({ initial: 64, maximum: 128 })
  const { exports } = await WebAssembly.instantiate(module, { env: { memory } })
  if (
    typeof exports.zds_activate !== 'function' ||
    typeof exports.zds_invoke !== 'function'
  )
    return new Error('Expected zds_activate and zds_invoke exports.')
  const activate = exports.zds_activate
  const invoke = exports.zds_invoke
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const encoder = new TextEncoder()

  function reply(raw: unknown): unknown {
    if (raw === 0n) return null
    if (typeof raw !== 'bigint')
      return new Error('Expected a Rust plugin result pointer and length.')
    const from = Number(BigInt.asUintN(64, raw) >> 32n)
    const length = Number(BigInt.asUintN(32, raw))
    if (length > MAX_MESSAGE_BYTES || from + length > memory.buffer.byteLength)
      return new Error(
        'Rust plugin result is outside its allowed memory range.'
      )
    return JSON.parse(
      decoder.decode(new Uint8Array(memory.buffer, from, length))
    )
  }

  const contributions = reply(activate())
  if (contributions instanceof Error) return contributions
  return {
    contributions,
    invoke(callback: number, input?: string) {
      let length = 0
      if (input !== undefined) {
        const encoded = encoder.encode(input)
        const inputPointer = exports.zds_input
        if (typeof inputPointer !== 'function')
          return new Error('Document callbacks require a zds_input export.')
        const from: unknown = inputPointer()
        if (
          typeof from !== 'number' ||
          !Number.isSafeInteger(from) ||
          from < 0 ||
          encoded.length > MAX_MESSAGE_BYTES ||
          from + encoded.length > memory.buffer.byteLength
        )
          return new Error(
            'Rust plugin input is outside its allowed memory range.'
          )
        new Uint8Array(memory.buffer, from, encoded.length).set(encoded)
        length = encoded.length
      }
      return reply(invoke(callback, length))
    },
  }
}

export type RustWorkerRequest =
  | { id: number; bytes: Uint8Array<ArrayBuffer> }
  | { id: number; callback: number; input?: string }

export type RustWorkerReply =
  | { id: number; value: unknown }
  | { id: number; error: string }

export function createRustWorkerHandler() {
  let guest:
    | Exclude<Awaited<ReturnType<typeof createRustGuest>>, Error>
    | undefined
  return async (request: RustWorkerRequest): Promise<RustWorkerReply> => {
    try {
      if ('bytes' in request) {
        const loaded = await createRustGuest(request.bytes)
        if (loaded instanceof Error)
          return { id: request.id, error: loaded.message }
        guest = loaded
        return { id: request.id, value: guest.contributions }
      }
      if (!guest)
        return { id: request.id, error: 'Rust plugin has not started.' }
      const value = guest.invoke(request.callback, request.input)
      return value instanceof Error
        ? { id: request.id, error: value.message }
        : { id: request.id, value }
    } catch (cause) {
      return {
        id: request.id,
        error: cause instanceof Error ? cause.message : String(cause),
      }
    }
  }
}
