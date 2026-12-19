import { execFileSync } from 'node:child_process'
import { createServer, loadEnv } from 'vite'

function mainCheckout() {
  const entries = execFileSync(
    'git',
    ['worktree', 'list', '--porcelain', '-z'],
    {
      encoding: 'utf8',
    }
  )
  return entries.split('\0', 1)[0].slice('worktree '.length)
}

function token(env) {
  return env.VITE_ZOO_API_TOKEN || env.VITE_KITTYCAD_API_TOKEN
}

function usesDevEndpoints(env) {
  return (
    env.VITE_ZOO_BASE_DOMAIN === 'dev.zoo.dev' &&
    !env.VITE_ZOO_API_BASE_URL &&
    !env.VITE_KITTYCAD_WEBSOCKET_URL &&
    !env.VITE_ZOOKEEPER_WEBSOCKET_URL &&
    !env.VITE_MLEPHANT_WEBSOCKET_URL
  )
}

export function localSignIn(env, readMain) {
  if (token(env)) {
    return { source: 'current checkout or shell' }
  }
  if (!usesDevEndpoints(env)) {
    throw new Error('Set VITE_ZOO_API_TOKEN locally for custom endpoints.')
  }
  const main = readMain()
  if (!main || !token(main)) {
    throw new Error(
      'No dev token found. Set VITE_ZOO_API_TOKEN in .env.development.local in this checkout or the main checkout.'
    )
  }
  if (!usesDevEndpoints(main)) {
    throw new Error(
      'The main checkout uses different endpoints. Set VITE_ZOO_API_TOKEN locally.'
    )
  }
  return { source: 'main checkout', token: token(main) }
}

function configureSignIn(env) {
  const login = localSignIn(env, () => {
    const main = mainCheckout()
    if (main !== process.cwd()) {
      return loadEnv('development', main)
    }
  })
  console.info(`Zoo dev token found in ${login.source}.`)
  if (login.token) {
    env.VITE_ZOO_API_TOKEN = login.token
  }
}

export function createLocalServer() {
  return createServer({
    server: { host: 'localhost', port: 3000, strictPort: true, open: false },
    plugins: [
      {
        name: 'zoo-local-sign-in',
        configResolved(config) {
          configureSignIn(config.env)
        },
      },
    ],
  })
}

async function start() {
  if (process.argv.includes('--check')) {
    configureSignIn(loadEnv('development', process.cwd()))
    return
  }

  const server = await createLocalServer()
  try {
    await server.listen()
  } catch (error) {
    await server.close()
    throw error
  }
  server.printUrls()
  server.bindCLIShortcuts()
}

if (import.meta.main) {
  start().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
