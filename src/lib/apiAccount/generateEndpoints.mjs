// Generate a small offline index from the public schema and published docs.
// curl -fsS https://api.zoo.dev/ -o /tmp/zoo-spec.json
// curl -fsS https://zoo.dev/docs/developer-tools/api/billing -o /tmp/zoo-billing.html
// node src/lib/apiAccount/generateEndpoints.mjs /tmp/zoo-spec.json /tmp/zoo-billing.html
import { readFileSync, writeFileSync } from 'node:fs'

const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const docs = readFileSync(process.argv[3], 'utf8')
const data = docs.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)
if (!data) throw new Error('Missing published endpoint index')
const { usageBased, noUsageCharge } = JSON.parse(data[1]).props.pageProps
const endpoints = {}
for (const { method, path, title, href } of [...usageBased, ...noUsageCharge]) {
  const operation = spec.paths[path]?.[method.toLowerCase()]
  if (
    !operation ||
    operation.tags?.some((tag) => tag === 'hidden' || tag === 'beta')
  )
    continue
  if (!href.startsWith('/docs/developer-tools/api/'))
    throw new Error('Unexpected docs link ' + href)
  endpoints[method + ' ' + path] = [href, title]
}
if (!Object.keys(endpoints).length) throw new Error('No matching endpoints')
// An operation can be public before the website publishes its reference page.
// Keep it searchable, then pick up the canonical link on the next regeneration.
for (const [path, methods] of Object.entries(spec.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    const call = method.toUpperCase() + ' ' + path
    if (
      !/^(get|post|put|patch|delete|head|options|trace)$/.test(method) ||
      !operation.summary ||
      !operation.tags?.length ||
      operation.tags.some((tag) => tag === 'hidden' || tag === 'beta')
    )
      continue
    endpoints[call] ??= [null, operation.summary]
  }
}
writeFileSync(
  new URL('./endpoints.json', import.meta.url),
  JSON.stringify(endpoints, null, 2) + '\n'
)
