/* eslint-disable no-restricted-imports -- This isolated production fixture uses real local module paths rather than application aliases. */
import { label } from './shared'
import './feature.css'

export async function describe() {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
  })
  const message = new Promise<string>((resolve, reject) => {
    worker.addEventListener('message', (event) => resolve(event.data), {
      once: true,
    })
    worker.addEventListener('error', reject, { once: true })
  })
  worker.postMessage('describe')
  try {
    const response = await fetch('/fixture.wasm')
    const { instance } = await WebAssembly.instantiate(
      await response.arrayBuffer()
    )
    const value = instance.exports.value
    if (typeof value !== 'function') throw new Error('Missing WASM export')
    return `${label}:${await message}:${value()}`
  } finally {
    worker.terminate()
  }
}
