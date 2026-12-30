import { createHash } from 'node:crypto'

// Both desktop apps serve the same isolated game frame and preview.
export function playgroundPages(html) {
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1]
  if (!script) throw new Error('Missing Playground renderer')
  const hash = createHash('sha256')
    .update(script.replace(/\r\n?/g, '\n'))
    .digest('base64')
  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; frame-src 'self'; script-src 'sha256-" +
    hash +
    "'"
  const world = html.replace(
    '<head>',
    '<head><meta name="world-frame"><meta http-equiv="Content-Security-Policy" content="' +
      policy.replace(
        "frame-src 'self'; script-src",
        "frame-src 'none'; script-src blob:"
      ) +
      '">'
  )
  const playground = html.replace(
    '<head>',
    '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">'
  )
  const draft = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'">
    <style>body{margin:0}iframe{width:100vw;height:100vh;border:0;display:block}</style>
    <iframe sandbox="allow-scripts" src="world.html"></iframe>`
  return {
    'world.html': world,
    'playground.html': playground,
    'draft.html': draft,
  }
}
