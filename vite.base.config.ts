import { builtinModules } from 'node:module'
import {
  type ConfigEnv,
  type Plugin,
  type UserConfig,
  createLogger,
} from 'vite'

import pkg from './package.json'

const publicAssetWarning =
  'Assets in public directory cannot be imported from JavaScript'

export function createCustomLogger() {
  const logger = createLogger()
  const originalWarn = logger.warn.bind(logger)
  logger.warn = (msg, opts) => {
    if (msg.includes(publicAssetWarning)) return
    originalWarn(msg, opts)
  }
  return logger
}

export const builtins = [
  'electron',
  ...builtinModules.map((m) => [m, `node:${m}`]).flat(),
]

export const external = [
  ...builtins,
  ...Object.keys(
    'dependencies' in pkg ? (pkg.dependencies as Record<string, unknown>) : {}
  ),
  'node:fs/promises',
]

const ignoredWatchPathNames = [
  'target',
  'dist',
  'build',
  'test-results',
  'playwright-report',
]

export const ignoredWatchPathGlobs = ignoredWatchPathNames.map(
  (pathName) => `**/${pathName}/**`
)

export function isIgnoredWatchPath(filePath: string) {
  const normalizedPath = filePath.replace(/\\/g, '/')
  const pathParts = normalizedPath.split('/')
  return ignoredWatchPathNames.some((ignoredPath) =>
    pathParts.includes(ignoredPath)
  )
}

export function getBuildConfig(env: ConfigEnv<'build'>): UserConfig {
  const { root, mode, command } = env

  return {
    root,
    mode,
    build: {
      // Prevent multiple builds from interfering with each other.
      emptyOutDir: false,
      // 🚧 Multiple builds may conflict.
      outDir: '.vite/build',
      watch:
        command === 'serve'
          ? {
              exclude: ignoredWatchPathGlobs,
            }
          : null,
      minify: command === 'build',
    },
    clearScreen: false,
  }
}

export function indexHtmlCsp(
  enabled: boolean,
  extraConnectSources: string[] = []
): Plugin {
  const csp = [
    //  By default, only allow same origin.
    "default-src 'self'",
    "worker-src 'self' blob:",
    // Allow inline styles and styles from the same origin. This is how we use CSS rightnow.
    "style-src 'self' 'unsafe-inline'",
    // Allow images from any source and inline images. We fetch user profile images from any origin.
    "img-src * blob: data: 'unsafe-inline'",
    "media-src 'self' https://zoo.dev",
    // Allow WebSocket connections and fetches to our API.
    `connect-src 'self' https://plausible.corp.zoo.dev https://api.zoo.dev wss://api.zoo.dev https://api.dev.zoo.dev wss://api.dev.zoo.dev https://api.zoogov.dev wss://api.zoogov.dev ${extraConnectSources.join(' ')}`.trim(),
    // Disallow legacy stuff
    "object-src 'none'",
  ]

  // Allow scripts from the same origin and from Plausible Analytics. Allow WASM execution.
  const cspScriptBase =
    "script-src 'self' 'wasm-unsafe-eval' https://plausible.corp.zoo.dev/js/script.tagged-events.js"

  // frame ancestors can only be blocked using HTTP headers (see vercel.json)
  const vercelCspBase = ["frame-ancestors 'none'"]

  const cspReporting = [
    'report-uri https://csp-logger.vercel.app/csp-report',
    'report-to csp-reporting-endpoint',
  ]

  const vercelCsp =
    csp
      .concat(vercelCspBase)
      .concat([
        // Disallow iframes. Iframes might access the parent electron state.
        "frame-src 'none'",
      ])
      .concat([cspScriptBase])
      .concat(cspReporting)
      .join('; ') + ';'

  const reportingEndpoints = {
    key: 'Reporting-Endpoints',
    value: 'csp-reporting-endpoint="https://csp-logger.vercel.app/csp-report"',
  }

  console.log('Content-Security-Policy for Vercel (prod) (vercel.json):')

  console.log(
    JSON.stringify(
      [
        reportingEndpoints,
        {
          key: 'Content-Security-Policy',
          value: vercelCsp,
        },
      ],
      null,
      2
    )
  )

  const vercelPreviewCsp = csp.map((directive) =>
    directive.startsWith('connect-src ')
      ? `${directive} https://huggingface.co https://*.cdn.hf.co https://*.xethub.hf.co`
      : directive
  )

  console.log('Content-Security-Policy for Vercel (preview) (vercel.json):')

  console.log(
    JSON.stringify(
      [
        reportingEndpoints,
        {
          key: 'Content-Security-Policy',
          value:
            vercelPreviewCsp
              .concat(vercelCspBase)
              .concat([
                // vercel.live is used for feedback scripts in preview deployments.
                "frame-src 'self' https://vercel.live",
                `${cspScriptBase} https://vercel.live/_next-live/feedback/feedback.js 'unsafe-eval'`,
              ])
              .concat(cspReporting)
              .join('; ') + ';',
        },
      ],

      null,
      2
    )
  )

  return {
    name: 'html-transform',
    transformIndexHtml(html: string) {
      let indexHtmlRegex =
        /<meta\shttp-equiv="Content-Security-Policy"\scontent="(.*?)">/
      if (!enabled) {
        // Web deployments that are deployed to vercel don't need a CSP in the indexHTML.
        // They get it through vercel.json.
        return html.replace(indexHtmlRegex, '')
      } else {
        return html.replace(
          indexHtmlRegex,
          `<meta http-equiv="Content-Security-Policy" content="${
            csp.concat([cspScriptBase]).join('; ') + ';'
          }">`
        )
      }
    },
  }
}
