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
    method: 'HEAD',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    throw new Error(
      `The pinned Mini model asset is unavailable: HTTP ${response.status} at ${destination}`
    )
  }
  const size = Number(response.headers.get('content-length'))
  if (size !== model.sizeBytes) {
    throw new Error(
      `The pinned Mini model asset has size ${size}; expected ${model.sizeBytes}`
    )
  }
  console.log(`Verified pinned Mini model asset: ${destination}`)
}
