let redirect
require('node:diagnostics_channel').subscribe('http.client.response.finish', ({ request, response }) => {
  const url = `${request.protocol}//${request.getHeader('host')}${request.path.split('?')[0]}`
  if (!url.includes('/dmgbuild-bundle-') && url !== redirect) return
  if (response.statusCode >= 400) console.error(`dmgbuild ${url === redirect ? 'redirect' : 'request'} failed (HTTP ${response.statusCode})`)
  redirect = response.headers.location && URL.parse(response.headers.location, url)?.href.split('?')[0]
})
