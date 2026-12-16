import { afterEach, expect, test, vi } from 'vitest'
import { parseLiveReview, requestReview } from '@src/lib/dfm/api'

const faceId = '5f8fbd52-7505-495a-8d4c-0fd976e29dcc'
const sha256 =
  '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81'
const payload = {
  manifest: { input: { format: '3dm', sha256 } },
  features: {
    schema: 'fruit-loops.feature-report',
    schema_version: 1,
    features: { pockets: { pocket1: { face_ids: [1], local_depth_mm: 7 } } },
    faces: [{ id: 1 }],
    coverage: { part_coverage: 'complete', unclassified_regions: [] },
  },
  dfm: {
    schema: 'fruit-loops.dfm-report',
    schema_version: 1,
    findings: [],
  },
  provenance: {
    archive_sha256: sha256,
    faces: [{ occt_face_id: 1, source_face_index: 0, uuid: faceId }],
  },
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('posts the exported body as bytes and uses the live face ID for focus', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload))
  vi.stubGlobal('fetch', send)
  const bytes = new Uint8Array([1, 2, 3]).buffer
  const { signal } = new AbortController()
  const response = await requestReview(
    'fixture-token',
    'https://api.test',
    { format: '3dm', bytes },
    signal
  )
  expect(send).toHaveBeenCalledWith(
    'https://api.test/user/dfm-review?format=3dm',
    expect.objectContaining({
      method: 'POST',
      headers: {
        Authorization: 'Bearer fixture-token',
        'Content-Type': 'application/octet-stream',
      },
      body: bytes,
      signal,
    })
  )
  if (response instanceof Error) throw response
  expect(parseLiveReview(response, [faceId])).toMatchObject({
    rows: { features: [{ faceIds: [faceId], measurements: ['Depth 7 mm'] }] },
  })
})

test('rejects a report linked to a different body', () => {
  expect(parseLiveReview(payload, ['unrelated-face'])).toMatchObject({
    message: 'The report faces do not match the live body.',
  })
})

test('reports a busy service for the affected solid', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
  )
  expect(
    await requestReview(
      'fixture-token',
      'https://api.test',
      {
        format: '3dm',
        bytes: new ArrayBuffer(0),
      },
      new AbortController().signal
    )
  ).toMatchObject({ message: 'The review service is busy. Try again.' })
})

test('retries one busy response and checks the report against the request bytes', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
    )
    .mockResolvedValueOnce(Response.json(payload))
  vi.stubGlobal('fetch', send)
  const response = await requestReview(
    'fixture-token',
    'https://api.test',
    {
      format: '3dm',
      bytes: new Uint8Array([1, 2, 4]).buffer,
    },
    new AbortController().signal
  )
  expect(send).toHaveBeenCalledTimes(2)
  expect(response).toMatchObject({
    message: 'The review does not match the exported model.',
  })
})

test('cancels a pending busy retry when the review is abandoned', async () => {
  vi.useFakeTimers()
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(null, { status: 429, headers: { 'Retry-After': '1' } })
    )
  vi.stubGlobal('fetch', send)
  const request = new AbortController()
  const pending = requestReview(
    'fixture-token',
    'https://api.test',
    { format: '3dm', bytes: new ArrayBuffer(0) },
    request.signal
  )
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(0)
  request.abort()
  await rejected
  expect(send).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

test('does not retry with a retired account or view', async () => {
  let current = true
  const send = vi.fn<typeof fetch>().mockImplementation(async () => {
    current = false
    return new Response(null, { status: 429, headers: { 'Retry-After': '0' } })
  })
  vi.stubGlobal('fetch', send)
  await requestReview(
    'fixture-token',
    'https://api.test',
    { format: '3dm', bytes: new ArrayBuffer(1) },
    new AbortController().signal,
    undefined,
    () => current
  )
  expect(send).toHaveBeenCalledTimes(1)
})
