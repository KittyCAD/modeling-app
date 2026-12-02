import metadataJson from '@src/lib/thirdParty/gpuColor/model.json'
import modelUrl from '@src/lib/thirdParty/gpuColor/model.bin?url'
import {
  ColorModel,
  labToRgb,
  parseMetadata,
  toHex,
} from '@src/lib/thirdParty/gpuColor/runtime'

let modelPromise: Promise<ColorModel> | undefined

async function loadModel(): Promise<ColorModel> {
  const response = await fetch(modelUrl)
  if (!response.ok)
    return Promise.reject(new Error('Local color model asset is unavailable'))
  return new ColorModel(
    parseMetadata(metadataJson),
    await response.arrayBuffer()
  )
}

/** Load the bundled weights once, with no remote model service or download. */
export function getLocalColorModel(): Promise<ColorModel> {
  modelPromise ??= loadModel().catch((error: unknown) => {
    modelPromise = undefined
    return Promise.reject(error)
  })
  return modelPromise
}

export function predictLocalColor(model: ColorModel, phrase: string): string {
  return toHex(labToRgb(model.predict(phrase)))
}
