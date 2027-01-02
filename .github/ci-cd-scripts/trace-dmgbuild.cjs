const redirects = new Set()
require('node:diagnostics_channel').subscribe('http.client.response.finish', ({ request, response }) => {
  const url = `${request.protocol}//${request.getHeader('host')}${request.path.split('?', 1)[0]}`
  const source = redirects.delete(url) ? 'redirect' : url.includes('/dmgbuild-bundle-') && 'request'
  if (source && response.statusCode >= 400) console.error(`dmgbuild ${source} failed (HTTP ${response.statusCode})`)
  if (source && response.headers.location) redirects.add(URL.parse(response.headers.location, url)?.href.split(/[?#]/, 1)[0])
})
