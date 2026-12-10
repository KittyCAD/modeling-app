const MAX_SOURCE_BYTES = 128_000

export async function POST(request: Request): Promise<Response> {
  if (
    request.headers.get('origin') !== new URL(request.url).origin ||
    request.headers.get('content-type') !== 'application/x-rust'
  ) {
    return new Response('Expected a same-origin Rust build request.', {
      status: 403,
    })
  }
  const endpoint = process.env.ZDS_RUST_COMPILER_URL
  const token = process.env.ZDS_RUST_COMPILER_TOKEN
  if (!endpoint?.startsWith('https://') || !token) {
    return new Response('The Rust compiler is unavailable.', { status: 503 })
  }
  const length = Number(request.headers.get('content-length'))
  if (
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > MAX_SOURCE_BYTES
  ) {
    return new Response('Expected up to 128 KB of Rust source.', {
      status: 413,
    })
  }
  try {
    const source = await request.arrayBuffer()
    if (source.byteLength !== length) {
      return new Response('Invalid Rust source length.', { status: 400 })
    }
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/x-rust',
      },
      body: source,
      redirect: 'error',
      signal: AbortSignal.timeout(55_000),
    })
    const status = upstream.status
    if (status !== 200 && status !== 422 && status !== 429) {
      return new Response('The Rust compiler is unavailable.', { status: 503 })
    }
    return new Response(upstream.body, {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type':
          status === 200 ? 'application/wasm' : 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return new Response('The Rust compiler is unavailable.', { status: 503 })
  }
}
