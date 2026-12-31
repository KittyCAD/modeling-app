import model from '../local-modeling-model.json' with { type: 'json' }
import vercel from '../vercel.json' with { type: 'json' }

const environment = process.env.VERCEL_ENV
const enabled =
  (environment === 'preview' &&
    process.env.VITE_LOCAL_MINI_ENABLED !== 'false') ||
  (environment === 'production' &&
    process.env.VITE_LOCAL_MINI_ENABLED === 'true')

if (enabled) {
  if (
    environment === 'production' &&
    !process.env.VITE_LOCAL_MODEL_ASSET_PATH
  ) {
    throw new Error('Set VITE_LOCAL_MODEL_ASSET_PATH before enabling Mini')
  }
  const assetPath = (
    process.env.VITE_LOCAL_MODEL_ASSET_PATH || '/mini-models'
  ).replace(/\/+$/, '')
  if (assetPath !== '/mini-models') {
    throw new Error('Mini requires the owned /mini-models asset path on Vercel')
  }

  const source = `${assetPath}/${model.sha256}/${model.filename}`
  const destination = `https://dl.zoo.dev${source}`
  if (model.url !== destination) {
    throw new Error('The pinned Mini model URL must use the owned asset route')
  }
  if (
    !vercel.rewrites.some(
      (rewrite) =>
        rewrite.source === source && rewrite.destination === destination
    )
  ) {
    throw new Error(`The Mini model route is missing or incorrect: ${source}`)
  }

  const response = await fetch(destination, {
    headers: { Range: 'bytes=0-3' },
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status !== 206) {
    await response.body?.cancel()
    throw new Error(
      response.ok
        ? `The pinned Mini model asset must support byte ranges: HTTP ${response.status} at ${destination}`
        : `The pinned Mini model asset is unavailable: HTTP ${response.status} at ${destination}`
    )
  }
  const contentRange = response.headers.get('content-range')
  if (contentRange !== `bytes 0-3/${model.sizeBytes}`) {
    await response.body?.cancel()
    throw new Error(
      `The pinned Mini model asset has an invalid Content-Range: ${contentRange}`
    )
  }
  const etag = response.headers.get('etag')
  if (!etag || etag.startsWith('W/')) {
    await response.body?.cancel()
    throw new Error('The pinned Mini model asset requires a strong ETag')
  }
  const size = Number(response.headers.get('content-length'))
  if (size !== 4) {
    await response.body?.cancel()
    throw new Error(
      `The pinned Mini model asset returned ${size} bytes; expected 4`
    )
  }
  const magic = new TextDecoder().decode(await response.arrayBuffer())
  if (magic !== 'GGUF') {
    throw new Error('The pinned Mini model asset is not a GGUF file')
  }
  console.log(`Verified pinned Mini model asset: ${destination}`)
}
