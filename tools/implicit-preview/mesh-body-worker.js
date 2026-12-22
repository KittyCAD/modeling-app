import {
  createExtractor,
  finishGeometry,
  analyticMesh,
} from './mesh-extractor.js'

let extractor
async function initialize() {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  })
  if (!adapter) throw Error('No worker WebGPU adapter')
  const device = await adapter.requestDevice()
  device.lost.then(() => {
    extractor = undefined
  })
  return createExtractor(device, 'gpu')
}

self.onmessage = async ({
  data: { field, resolution, pass, smooth, warm },
}) => {
  try {
    let geometry = field && analyticMesh(field, pass)
    if (!geometry) {
      extractor ??= initialize().catch((error) => {
        extractor = undefined
        throw error
      })
      const gpu = await extractor
      if (warm) {
        self.postMessage({ result: null })
        return
      }
      const positions = await gpu.extract(field, resolution, () => true)
      geometry = finishGeometry(positions, smooth)
    }
    const position = geometry.attributes.position.array
    const normal = geometry.attributes.normal.array
    const index = geometry.index?.array
    const transfer = [position.buffer, normal.buffer]
    if (index) transfer.push(index.buffer)
    self.postMessage({ result: { position, normal, index } }, transfer)
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
