import { MAX_RUST_PLUGIN_BYTES } from '@src/lib/communityPlugins/rustGuest'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  readManifestFields,
  type PluginSource,
} from '@src/lib/communityPlugins/source'
import { isErr } from '@src/lib/trap'

type RustPluginSource = Extract<PluginSource, { kind: 'rust' }>

export async function readRustBuild(
  source: string,
  wasm: Uint8Array<ArrayBuffer>
): Promise<RustPluginSource | Error> {
  if (wasm.byteLength > MAX_RUST_PLUGIN_BYTES)
    return new Error('Rust plugin build exceeds 1 MB.')
  try {
    const module = await WebAssembly.compile(wasm)
    const versioned = WebAssembly.Module.customSections(
      module,
      'zds.plugin.metadata'
    )
    const original = WebAssembly.Module.customSections(module, 'zds.plugin')
    const section = versioned[0] ?? original[0]
    if (
      !section ||
      versioned.length + original.length !== 1 ||
      section.byteLength > 8192
    )
      return new Error(
        'Expected one Rust plugin metadata section from export_plugin!.'
      )
    const bytes = new Uint8Array(section)
    const apiVersion = versioned.length ? bytes[0] : 1
    if (apiVersion === undefined)
      return new Error('Rust plugin metadata is missing its API version.')
    if (apiVersion !== 1)
      return new Error(
        `This version of ZDS does not support Rust plugin API ${apiVersion}.`
      )
    const header = versioned.length ? bytes.subarray(1) : bytes
    const [id, name, description, end, ...extra] = new TextDecoder('utf-8', {
      fatal: true,
    })
      .decode(header.subarray(1))
      .split('\0')
    const flags = header[0]
    if (flags === undefined || flags > 15 || end !== '' || extra.length)
      return new Error('Invalid Rust plugin metadata.')
    const permissions = [
      'ui.notify',
      'document.read',
      'document.runAutomatically',
      'document.write',
    ].filter((_, index) => flags & (1 << index))
    const manifest = readManifestFields({
      id,
      name,
      description,
      apiVersion,
      permissions,
    })
    return isErr(manifest) ? manifest : { kind: 'rust', source, manifest, wasm }
  } catch {
    return new Error(
      'The Rust compiler returned invalid WebAssembly or metadata.'
    )
  }
}

export async function compileRustPlugin(
  source: string,
  signal: AbortSignal
): Promise<RustPluginSource | Error> {
  const bytes = new TextEncoder().encode(source)
  if (bytes.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  try {
    const response = await fetch('/api/community-plugins/compile-rust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-rust' },
      body: bytes,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    })
    const type = response.headers.get('content-type')
    if (response.status === 422 && type?.startsWith('text/plain')) {
      return new Error(
        (await response.text()).trim() || 'The Rust build failed.'
      )
    }
    if (response.status === 429)
      return new Error('The Rust compiler is busy. Try again shortly.')
    if (!response.ok || type !== 'application/wasm')
      return new Error('The Rust compiler is unavailable.')
    return await readRustBuild(
      source,
      new Uint8Array(await response.arrayBuffer())
    )
  } catch {
    return new Error('The Rust build did not complete. Try again.')
  }
}
