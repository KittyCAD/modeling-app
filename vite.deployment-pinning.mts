import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import MagicString from 'magic-string'
import remapping from '@ampproject/remapping'
import postcss from 'postcss'
import valueParser from 'postcss-value-parser'
import { normalizePath, type Plugin, type ResolvedConfig } from 'vite'

/** Public Vercel build metadata, never credentials. Each tab retains these IDs in its asset URLs. */
export interface DeploymentEnvironment {
  VERCEL?: string
  VERCEL_SKEW_PROTECTION_ENABLED?: string
  VERCEL_DEPLOYMENT_ID?: string
}

const preloadHelper = '\0vite/preload-helper.js'
const cssCheck = 'dep.endsWith(".css")'

/**
 * Pin the completed asset graph after Vite has discovered CSS and preload dependencies.
 * Changing import specifiers earlier would prevent Vite from finding their unqueried bundle names.
 * A cookie is deliberately avoided: tabs opened on different deployments share cookies.
 */
export function vercelDeploymentPinning(
  environment: DeploymentEnvironment = process.env
): Plugin | undefined {
  if (environment.VERCEL !== '1') return
  const deployment = environment.VERCEL_DEPLOYMENT_ID
  let config: ResolvedConfig
  return {
    name: 'zds:vercel-deployment-pinning',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      if (
        environment.VERCEL_SKEW_PROTECTION_ENABLED !== '1' ||
        !deployment?.trim()
      )
        throw new Error(
          'Vercel deployment pinning requires Skew Protection and exposed VERCEL_DEPLOYMENT_ID. Enable them in the Vercel project settings before building.'
        )
      config = resolved
    },
    // Explicitly version chunk names too; post-build URL edits must not reuse an immutable URL from another deployment.
    augmentChunkHash: () => deployment,
    transform(code, id) {
      if (id !== preloadHelper) return
      if (!code.includes(cssCheck))
        this.error(
          'Vite changed its CSS preload helper; update deployment pinning before deploying.'
        )
      const edited = new MagicString(code)
      const start = code.indexOf(cssCheck)
      edited.overwrite(
        start,
        start + cssCheck.length,
        'new URL(dep, document.baseURI).pathname.endsWith(".css")'
      )
      return {
        code: edited.toString(),
        map: edited.generateMap({ hires: true }),
      }
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        if (!deployment) this.error('Missing Vercel deployment ID')
        const assets = new Set(
          Object.keys(bundle).filter((name) => !name.endsWith('.html'))
        )
        const publicStyles = new Set<string>()
        if (config.publicDir) {
          for (const entry of await readdir(config.publicDir, {
            recursive: true,
            withFileTypes: true,
          }))
            if (!entry.isDirectory()) {
              const path = join(entry.parentPath, entry.name)
              const fileName = normalizePath(relative(config.publicDir, path))
              assets.add(fileName)
              // Vite copies public CSS unchanged; its font/image requests also need the deployment ID.
              if (fileName.endsWith('.css')) {
                publicStyles.add(fileName)
                this.emitFile({
                  type: 'asset',
                  fileName,
                  source: await readFile(path, 'utf8'),
                })
              }
            }
        }
        const base =
          config.base === './' || config.base === '' ? '/' : config.base
        const pin = (value: string, host: string) =>
          pinAssetUrl(value, host, assets, deployment, base)
        for (const output of Object.values(bundle)) {
          if (output.fileName.endsWith('.html') && output.type === 'asset') {
            output.source = String(output.source).replace(
              /\b(src|href|poster)=(['"])(.*?)\2/gi,
              (match, attribute: string, quote: string, value: string) => {
                const next = pin(
                  value.replaceAll('&amp;', '&'),
                  output.fileName
                )
                return next === value
                  ? match
                  : `${attribute}=${quote}${next.replaceAll('&', '&amp;')}${quote}`
              }
            )
          } else if (/\.(?:m?js)$/.test(output.fileName)) {
            const source =
              output.type === 'chunk'
                ? output.code
                : typeof output.source === 'string'
                  ? output.source
                  : new TextDecoder().decode(output.source)
            const edited = new MagicString(source)
            visit(this.parse(source), (start, end, value) => {
              const next = pin(value, output.fileName)
              if (next !== value)
                edited.overwrite(start, end, JSON.stringify(next))
            })
            for (const match of source.matchAll(
              /[#@] sourceMappingURL=(\S+)/g
            )) {
              const start = match.index + match[0].indexOf(match[1])
              edited.overwrite(
                start,
                start + match[1].length,
                pin(match[1], output.fileName)
              )
            }
            if (!edited.hasChanged()) continue
            const mapAsset = bundle[`${output.fileName}.map`]
            const previous =
              output.type === 'chunk'
                ? output.map
                : mapAsset?.type === 'asset'
                  ? JSON.parse(String(mapAsset.source))
                  : undefined
            const map = previous
              ? remapping(
                  [
                    edited.generateMap({
                      hires: true,
                      source: output.fileName,
                    }),
                    previous,
                  ],
                  () => null
                )
              : undefined
            if (output.type === 'chunk') {
              output.code = edited.toString()
              if (map) {
                if (typeof map.mappings !== 'string')
                  this.error('Expected an encoded source map')
                output.map = {
                  file: output.fileName,
                  version: map.version,
                  names: map.names,
                  sources: map.sources.map((source) => source ?? ''),
                  sourcesContent: map.sourcesContent?.map(
                    (source) => source ?? ''
                  ),
                  mappings: map.mappings,
                  toString: () => map.toString(),
                  toUrl: () =>
                    `data:application/json;charset=utf-8;base64,${Buffer.from(map.toString()).toString('base64')}`,
                }
              }
            } else {
              output.source = edited.toString()
            }
            if (map && mapAsset?.type === 'asset')
              mapAsset.source = map.toString()
          } else if (
            output.type === 'asset' &&
            output.fileName.endsWith('.css')
          ) {
            const rewriteValue = (value: string) => {
              const parsed = valueParser(value)
              parsed.walk((node) => {
                if (
                  node.type === 'string' &&
                  /@import\s*$/.test(value.slice(0, node.sourceIndex))
                )
                  node.value = pin(node.value, output.fileName)
                if (
                  node.type === 'function' &&
                  node.value.toLowerCase() === 'url'
                ) {
                  const url = node.nodes[0]
                  if (url?.type === 'word' || url?.type === 'string')
                    url.value = pin(url.value, output.fileName)
                  return false
                }
              })
              return parsed.toString()
            }
            if (publicStyles.has(output.fileName)) {
              // Preserve browser-tolerated syntax in copied stylesheets instead of reparsing/normalizing it.
              output.source = rewriteValue(String(output.source))
              continue
            }
            const css = postcss.parse(String(output.source), {
              from: output.fileName,
            })
            css.walkDecls((declaration) => {
              declaration.value = rewriteValue(declaration.value)
            })
            css.walkAtRules('import', (rule) => {
              const parsed = valueParser(rule.params)
              const first = parsed.nodes[0]
              if (first?.type === 'string') {
                first.value = pin(first.value, output.fileName)
                rule.params = parsed.toString()
              } else rule.params = rewriteValue(rule.params)
            })
            const mapAsset = bundle[`${output.fileName}.map`]
            const result = css.toResult({
              to: output.fileName,
              map:
                mapAsset?.type === 'asset'
                  ? {
                      prev: String(mapAsset.source),
                      inline: false,
                      annotation: false,
                    }
                  : false,
            })
            output.source = result.css.replace(
              /([#@] sourceMappingURL=)([^\s*]+)/g,
              (_match, prefix: string, url: string) =>
                `${prefix}${pin(url, output.fileName)}`
            )

            if (result.map && mapAsset?.type === 'asset')
              mapAsset.source = result.map.toString()
          }
        }
      },
    },
  }
}

/** Match emitted/public files only. Routes, external services, fragments, and user documents are not deployment assets. */
export function pinAssetUrl(
  value: string,
  host: string,
  assets: ReadonlySet<string>,
  deployment: string,
  base = '/'
) {
  if (
    !value ||
    value.trim() !== value ||
    /[\r\n\t]/.test(value) ||
    value.startsWith('?') ||
    value.startsWith('#') ||
    value.startsWith('//') ||
    /^[a-z][\w+.-]*:/i.test(value)
  )
    return value
  const origin = 'https://build.invalid'
  if (!URL.canParse(value, `${origin}${base}${host}`)) return value
  const resolved = new URL(value, `${origin}${base}${host}`)
  const rooted = new URL(value, `${origin}${base}`)
  const file = (url: URL) => {
    if (!url.pathname.startsWith(base)) return ''
    try {
      return decodeURIComponent(url.pathname).slice(base.length)
    } catch {
      // Most string literals are not URLs; a bare percent sign is ordinary application text.
      return ''
    }
  }
  if (!assets.has(file(resolved)) && !assets.has(file(rooted))) return value
  const hashAt = value.indexOf('#')
  const hash = hashAt < 0 ? '' : value.slice(hashAt)
  const withoutHash = hashAt < 0 ? value : value.slice(0, hashAt)
  const queryAt = withoutHash.indexOf('?')
  const pathname = queryAt < 0 ? withoutHash : withoutHash.slice(0, queryAt)
  const query = new URLSearchParams(
    queryAt < 0 ? '' : withoutHash.slice(queryAt + 1)
  )
  query.set('dpl', deployment)
  return `${pathname}?${query}${hash}`
}

/** Rollup's parsed tree is acyclic. Visit string literals, including static template URLs, without rewriting arbitrary source text. */
function visit(
  node: unknown,
  replace: (start: number, end: number, value: string) => void
) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) visit(child, replace)
    return
  }
  if (
    'type' in node &&
    node.type === 'Literal' &&
    'value' in node &&
    typeof node.value === 'string' &&
    'start' in node &&
    typeof node.start === 'number' &&
    'end' in node &&
    typeof node.end === 'number'
  )
    replace(node.start, node.end, node.value)
  else if (
    'type' in node &&
    node.type === 'TemplateLiteral' &&
    'expressions' in node &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    'quasis' in node &&
    Array.isArray(node.quasis) &&
    'start' in node &&
    typeof node.start === 'number' &&
    'end' in node &&
    typeof node.end === 'number'
  ) {
    const value = node.quasis[0]?.value?.cooked
    if (typeof value === 'string') replace(node.start, node.end, value)
  } else for (const child of Object.values(node)) visit(child, replace)
}
