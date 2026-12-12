import {
  type EnvironmentConfigurationRuntime,
  ZOO_DOMAIN_STAGING,
} from '@src/lib/constants'

export function generateDomainsFromBaseDomain(baseDomain: string | undefined) {
  const normalizedBaseDomain = baseDomain ?? ''

  return {
    API_URL: `https://api.${normalizedBaseDomain}`,
    SITE_URL: `https://${normalizedBaseDomain}`,
    KITTYCAD_WEBSOCKET_URL: `wss://api.${normalizedBaseDomain}/ws/modeling/commands`,
    ZOOKEEPER_WEBSOCKET_URL: `wss://api.${normalizedBaseDomain}/ws/ml/copilot`,
    APP_URL: `https://app.${normalizedBaseDomain}`,
  }
}

export type EnvironmentVariables = {
  readonly NODE_ENV: string | undefined
  readonly VITE_ZOO_BASE_DOMAIN: string | undefined
  readonly VITE_ZOO_API_BASE_URL: string | undefined
  readonly VITE_KITTYCAD_WEBSOCKET_URL: string | undefined
  readonly VITE_ZOOKEEPER_WEBSOCKET_URL: string | undefined
  /** Legacy name accepted for existing local environments. */
  readonly VITE_MLEPHANT_WEBSOCKET_URL?: string | undefined
  readonly VITE_ZOO_API_TOKEN: string | undefined
  readonly VITE_ZOO_SITE_BASE_URL: string | undefined
  readonly VITE_ZOO_SITE_APP_URL: string | undefined
}

type EnvironmentNameSource = Pick<
  EnvironmentVariables,
  'VITE_ZOO_BASE_DOMAIN' | 'VITE_ZOO_API_BASE_URL'
>

export function getEnvironmentNameFromEnv(
  environmentVariables: EnvironmentNameSource
) {
  const baseDomain = environmentVariables.VITE_ZOO_BASE_DOMAIN
  if (baseDomain) {
    return baseDomain
  }

  const apiBaseUrl = environmentVariables.VITE_ZOO_API_BASE_URL
  if (apiBaseUrl) {
    return new URL(apiBaseUrl).hostname.replace(/^api\./, '')
  }

  return undefined
}

/** Store the environment in memory to be accessed during runtime */
let ENVIRONMENT: EnvironmentConfigurationRuntime | null = null
type EnvironmentDomainChangeListener = () => void
const environmentDomainChangeListeners =
  new Set<EnvironmentDomainChangeListener>()

export function onEnvironmentDomainChange(
  listener: EnvironmentDomainChangeListener
) {
  environmentDomainChangeListeners.add(listener)
  return () => environmentDomainChangeListeners.delete(listener)
}

function notifyEnvironmentDomainChange() {
  for (const listener of environmentDomainChangeListeners) {
    listener()
  }
}

export function normalizeApiSubdomainOverride(
  requestedValue: string,
  baseDomain: string
) {
  let hostname = requestedValue.trim().toLowerCase()
  if (!hostname) return ''

  if (hostname.includes('://')) {
    try {
      hostname = new URL(hostname).hostname
    } catch {
      return new Error('Invalid API subdomain override')
    }
  }

  const suffix = `.${baseDomain.toLowerCase()}`
  const subdomain = hostname.endsWith(suffix)
    ? hostname.slice(0, -suffix.length)
    : hostname
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) {
    return new Error('Invalid API subdomain override')
  }
  return subdomain
}

const BROWSER_API_OVERRIDE_KEY = 'zds-api-subdomain-override'

export function getBrowserApiOverrideDomain() {
  if (typeof window === 'undefined' || !window.location || window.electron)
    return undefined
  const { hostname, protocol } = window.location
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    (protocol === 'https:' &&
      (hostname === `app.${ZOO_DOMAIN_STAGING}` ||
        hostname.endsWith(`.vercel.${ZOO_DOMAIN_STAGING}`)))
  ) {
    return ZOO_DOMAIN_STAGING
  }
}

export function readBrowserApiSubdomain() {
  const domain = getBrowserApiOverrideDomain()
  if (!domain) return ''
  try {
    const subdomain = normalizeApiSubdomainOverride(
      window.localStorage.getItem(BROWSER_API_OVERRIDE_KEY) ?? '',
      domain
    )
    return typeof subdomain === 'string' ? subdomain : ''
  } catch {
    return ''
  }
}

export function saveBrowserApiSubdomain(value: string) {
  const domain = getBrowserApiOverrideDomain()
  if (!domain) return new Error('API overrides are unavailable on this site.')
  const subdomain = normalizeApiSubdomainOverride(value, domain)
  if (subdomain instanceof Error) return subdomain
  try {
    if (subdomain) {
      window.localStorage.setItem(BROWSER_API_OVERRIDE_KEY, subdomain)
    } else {
      window.localStorage.removeItem(BROWSER_API_OVERRIDE_KEY)
    }
  } catch {
    return new Error('Your browser could not save the API override.')
  }
}

/** Update the runtime environment */
export const updateEnvironment = (environment: string | null) => {
  if (environment === '') {
    console.log('reject updating environment: value is the empty string')
    return
  }

  if (environment === null) {
    ENVIRONMENT = null
  } else {
    if (ENVIRONMENT) {
      if (ENVIRONMENT.domain !== environment) {
        ENVIRONMENT.apiSubdomain = undefined
      }
      ENVIRONMENT.domain = environment
    } else {
      ENVIRONMENT = {
        domain: environment,
      }
    }
  }
  console.log('updating environment:', environment)
  notifyEnvironmentDomainChange()
}

export const updateEnvironmentKittycadWebSocketUrl = (
  environmentName: string,
  kittycadWebSocketUrl: string
) => {
  if (!ENVIRONMENT) return
  if (ENVIRONMENT.domain === environmentName) {
    ENVIRONMENT.kittycadWebSocketUrl = kittycadWebSocketUrl
  }
}

export const updateEnvironmentApiSubdomain = (
  environmentName: string,
  apiSubdomain: string
) => {
  if (!ENVIRONMENT || ENVIRONMENT.domain !== environmentName) return
  const subdomain = apiSubdomain || undefined
  if (ENVIRONMENT.apiSubdomain === subdomain) return
  ENVIRONMENT.apiSubdomain = subdomain
  notifyEnvironmentDomainChange()
}

export const updateEnvironmentZookeeperWebSocketUrl = (
  environmentName: string,
  zookeeperWebSocketUrl: string
) => {
  if (!ENVIRONMENT) return
  if (ENVIRONMENT.domain === environmentName) {
    ENVIRONMENT.zookeeperWebSocketUrl = zookeeperWebSocketUrl
  }
}

// Do not export the entire Environment! Use env()
const getEnvironmentFromThisFile = (baseDomain: string | undefined) => {
  return (
    ENVIRONMENT || {
      domain: baseDomain ?? '',
      apiSubdomain: undefined,
      kittycadWebSocketUrl: undefined,
      zookeeperWebSocketUrl: undefined,
      mlephantWebSocketUrl: undefined,
    }
  )
}

export const viteEnv = () => {
  // It turns out import.meta.env is a really fucky env var passing method.
  // It's purely generated by Vite and nothing else.
  // For Jest tests, we use babel to deal with it (it's a Syntax error otherwise)
  // @ts-ignore: TS1343
  return import.meta.env
}

export const windowElectronProcessEnv = () => {
  return typeof window !== 'undefined' && typeof window.electron !== 'undefined'
    ? window?.electron?.process?.env
    : undefined
}

export const processEnv = () => {
  if (typeof process === 'undefined') {
    // Web, no window.process or process
    return undefined
  }

  // An empty process.env is effectively undefined
  if (Object.keys(process.env).length === 0) {
    return undefined
  }

  return process.env
}

/**
 * This function will work in any runtime. Note that we shouldn't be using this for any values outside of the
 * EnvironmentVariables type. This is not going to replace process.env.
 *
 * Vite -> node.js -> bridge -> javascript
 * We want to have the node.js and javascript runtime share the same code for getting these important configurations.
 */
export default (): EnvironmentVariables => {
  // Compute the possible environment variables, order operation is important
  // runtime (TODO) > process.env > window.electron.process.env > import.meta.env
  const viteOnly = viteEnv()
  const windowElectronProcessEnvOnly = windowElectronProcessEnv()
  const processEnvOnly = processEnv()
  const env = processEnvOnly || windowElectronProcessEnvOnly || viteOnly
  const environmentVariablesSource = env as EnvironmentVariables & {
    VITE_KITTYCAD_API_TOKEN?: string | undefined
  }
  const zooApiBaseUrl =
    'VITE_ZOO_API_BASE_URL' in environmentVariablesSource
      ? environmentVariablesSource.VITE_ZOO_API_BASE_URL
      : undefined

  const browserApiSubdomain = readBrowserApiSubdomain()
  let BASE_DOMAIN = browserApiSubdomain
    ? ZOO_DOMAIN_STAGING
    : environmentVariablesSource.VITE_ZOO_BASE_DOMAIN
  let {
    API_URL,
    SITE_URL,
    KITTYCAD_WEBSOCKET_URL,
    ZOOKEEPER_WEBSOCKET_URL,
    APP_URL,
  } = generateDomainsFromBaseDomain(BASE_DOMAIN)

  /**
   * If you are desktop, see if you have any runtime environment which can be read from disk and
   * populated during the sign in workflow.
   * A built binary will allow the user to sign into different environments on the desktop
   */
  const environment = getEnvironmentFromThisFile(BASE_DOMAIN)
  if (
    typeof window !== 'undefined' &&
    window.electron &&
    environment &&
    environment.domain
  ) {
    const environmentDomains = generateDomainsFromBaseDomain(environment.domain)
    API_URL = environmentDomains.API_URL
    SITE_URL = environmentDomains.SITE_URL
    KITTYCAD_WEBSOCKET_URL = environmentDomains.KITTYCAD_WEBSOCKET_URL
    ZOOKEEPER_WEBSOCKET_URL = environmentDomains.ZOOKEEPER_WEBSOCKET_URL
    APP_URL = environmentDomains.APP_URL
    BASE_DOMAIN = environment.domain
  }

  /**
   * Allow .env.development.local to override default URLs
   */
  if (zooApiBaseUrl && zooApiBaseUrl !== 'undefined') {
    API_URL = zooApiBaseUrl
  }
  if (
    environmentVariablesSource.VITE_KITTYCAD_WEBSOCKET_URL &&
    environmentVariablesSource.VITE_KITTYCAD_WEBSOCKET_URL !== 'undefined'
  ) {
    KITTYCAD_WEBSOCKET_URL =
      environmentVariablesSource.VITE_KITTYCAD_WEBSOCKET_URL
  }
  const envZookeeperWebSocketUrl =
    environmentVariablesSource.VITE_ZOOKEEPER_WEBSOCKET_URL &&
    environmentVariablesSource.VITE_ZOOKEEPER_WEBSOCKET_URL !== 'undefined'
      ? environmentVariablesSource.VITE_ZOOKEEPER_WEBSOCKET_URL
      : environmentVariablesSource.VITE_MLEPHANT_WEBSOCKET_URL &&
          environmentVariablesSource.VITE_MLEPHANT_WEBSOCKET_URL !== 'undefined'
        ? environmentVariablesSource.VITE_MLEPHANT_WEBSOCKET_URL
        : undefined
  if (envZookeeperWebSocketUrl) {
    ZOOKEEPER_WEBSOCKET_URL = envZookeeperWebSocketUrl
  }

  if (browserApiSubdomain) {
    API_URL = `https://${browserApiSubdomain}.${ZOO_DOMAIN_STAGING}`
  } else if (environment.apiSubdomain) {
    API_URL = `https://${environment.apiSubdomain}.${environment.domain || BASE_DOMAIN}`
  }

  // Allow the in-app settings to override local WebSocket URLs
  if (environment.kittycadWebSocketUrl) {
    KITTYCAD_WEBSOCKET_URL = environment.kittycadWebSocketUrl
  }
  const environmentZookeeperWebSocketUrl =
    environment.zookeeperWebSocketUrl ?? environment.mlephantWebSocketUrl
  if (environmentZookeeperWebSocketUrl) {
    ZOOKEEPER_WEBSOCKET_URL = environmentZookeeperWebSocketUrl
  }

  const environmentVariables: EnvironmentVariables = {
    NODE_ENV: environmentVariablesSource.NODE_ENV || viteOnly.MODE || undefined,
    VITE_ZOO_BASE_DOMAIN: BASE_DOMAIN || undefined,
    VITE_ZOO_API_BASE_URL: API_URL || undefined,
    VITE_KITTYCAD_WEBSOCKET_URL: KITTYCAD_WEBSOCKET_URL || undefined,
    VITE_ZOOKEEPER_WEBSOCKET_URL: ZOOKEEPER_WEBSOCKET_URL || undefined,
    VITE_ZOO_API_TOKEN:
      environmentVariablesSource.VITE_ZOO_API_TOKEN ||
      environmentVariablesSource.VITE_KITTYCAD_API_TOKEN ||
      undefined,
    VITE_ZOO_SITE_BASE_URL: SITE_URL || undefined,
    VITE_ZOO_SITE_APP_URL: APP_URL || undefined,
  }

  return environmentVariables
}
