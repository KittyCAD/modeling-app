// Build paired viewer fixtures through the same KCL worker as live edits.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { startWorker } from './worker.mjs'

const samples = process.argv[2] ?? '../kcl-corpus/corpus/modeling-app-samples'
const out = 'target/implicit-fixtures'
await mkdir(out, { recursive: true })
const worker = await startWorker(
  resolve(
    process.env.IMPLICIT_ENGINE ?? '../engine/target/release/examples/implicit'
  )
)
try {
  for (const name of ['cone', 'golf-tee', 'engine-valve', 'bike-hub-washer']) {
    const source = await readFile(resolve(samples, name, 'main.kcl'), 'utf8')
    for (const mode of ['field', 'native']) {
      const { payload, error, nativeSolids, executionMs, bytes } =
        await worker.run({ revision: 1, mode, source })
      if (error || !bytes || (mode === 'field' && nativeSolids !== 0)) {
        throw Error(error?.message ?? 'Invalid preview')
      }
      const data = Buffer.from(payload, 'base64')
      const native = mode === 'native'
      await writeFile(
        resolve(out, name + (native ? '.3dm' : '.json')),
        native ? zstdDecompressSync(data) : data
      )
      console.log({ name, mode, nativeSolids, executionMs, bytes })
    }
  }
} finally {
  await worker.close()
}
