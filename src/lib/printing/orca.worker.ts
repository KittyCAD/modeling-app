import { sliceMesh, type Engine, type Profile } from '@src/lib/printing/orca'
import {
  orcaRoot,
  type SliceInput,
  type SliceMessage,
} from '@src/lib/printing/slicing'

type Factory = (options: {
  wasmBinary: Uint8Array
  print: () => void
  printErr: () => void
}) => Promise<Engine>

function send(message: SliceMessage, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer })
}

async function load(file: string) {
  const response = await fetch(orcaRoot + file, {
    mode: 'same-origin',
    redirect: 'error',
  })
  if (!response.ok)
    return Promise.reject(
      new Error('Could not load OrcaSlicer. Check your connection and retry.')
    )
  return response
}

async function slice(input: SliceInput) {
  send({ type: 'progress', stage: 'Loading OrcaSlicer…' })
  const moduleUrl = orcaRoot + 'slicer.js'
  const [runtime, wasm, profile] = await Promise.all([
    import(/* @vite-ignore */ moduleUrl) as Promise<{ default: Factory }>,
    load('slicer.wasm').then((res) => res.arrayBuffer()),
    load(input.settings.printer + '.json').then(
      (res) => res.json() as Promise<Profile>
    ),
  ])
  const engine = await runtime.default({
    wasmBinary: new Uint8Array(wasm),
    print: () => {},
    printErr: () => {},
  })
  const output = await sliceMesh(engine, profile, input, (stage) =>
    send({ type: 'progress', stage })
  )
  send({ type: 'done', output }, [
    output.paths.segments.buffer,
    output.gcode.buffer,
    output.project.buffer,
  ])
}

self.onmessage = ({ data }: MessageEvent<SliceInput>) => {
  slice(data).catch((error: unknown) => {
    send({
      type: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'OrcaSlicer could not slice this part. Try a simpler solid.',
    })
  })
}
