import { createKCClient } from '@src/lib/kcClient'
import { isArray, isRecord } from '@src/lib/utils'
import { parseReviewReports } from '@src/lib/dfm/reports'

export type ReviewArchive = { format: 'step' | '3dm'; bytes: ArrayBuffer }

export async function requestReview(
  token: string,
  baseUrl: string | undefined,
  archive: ReviewArchive,
  signal: AbortSignal,
  cutter?: number,
  isCurrent: () => boolean = () => true
) {
  const client = createKCClient(token, baseUrl, { signal })
  const fetch = client.fetch
  if (!fetch)
    return new Error('The manufacturing review service is unavailable.')
  const query = new URLSearchParams({ format: archive.format })
  if (cutter !== undefined) query.set('cutter_diameter_mm', String(cutter))
  const send = () =>
    fetch(`${client.baseUrl}/user/dfm-review?${query}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: archive.bytes,
      signal,
    })
  let response = await send()
  if (response.status === 429) {
    const retrySeconds = Number(response.headers.get('Retry-After') ?? 1)
    if (
      Number.isFinite(retrySeconds) &&
      retrySeconds >= 0 &&
      retrySeconds <= 2
    ) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, retrySeconds * 1000)
        signal.addEventListener('abort', finish, { once: true })
        if (signal.aborted) finish()
      })
      signal.throwIfAborted()
      if (!isCurrent()) return new Error('The active model or account changed.')
      response = await send()
    }
  }
  if (!response.ok) {
    if (response.status === 413)
      return new Error('This solid is too large to review.')
    if (response.status === 401 || response.status === 403)
      return new Error('Your account cannot run this manufacturing review.')
    if (response.status === 429 || response.status === 503)
      return new Error('The review service is busy. Try again.')
    return new Error('The service could not analyze this solid.')
  }

  const report: unknown = await response.json()
  if (
    !isRecord(report) ||
    !isRecord(report.manifest) ||
    !isRecord(report.manifest.input)
  )
    return new Error(
      'The manufacturing review service returned an invalid report.'
    )
  const digest = await crypto.subtle.digest('SHA-256', archive.bytes)
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
  if (
    report.manifest.input.format !== archive.format ||
    report.manifest.input.sha256 !== hex ||
    (archive.format === '3dm' &&
      (!isRecord(report.provenance) ||
        report.provenance.archive_sha256 !== hex))
  )
    return new Error('The review does not match the exported model.')
  return report
}

function verifyLiveFaceMap(
  provenance: unknown,
  liveChildren: readonly string[]
) {
  const invalid = new Error('The report faces do not match the live body.')
  if (!isRecord(provenance) || !isArray(provenance.faces)) return invalid

  const indices = new Set<number>()
  const map = new Map<number, string>()
  for (const face of provenance.faces) {
    if (!isRecord(face)) return invalid
    const { occt_face_id, source_face_index, uuid } = face
    if (
      typeof occt_face_id !== 'number' ||
      !Number.isSafeInteger(occt_face_id) ||
      occt_face_id <= 0 ||
      map.has(occt_face_id) ||
      typeof source_face_index !== 'number' ||
      !Number.isSafeInteger(source_face_index) ||
      source_face_index < 0 ||
      source_face_index >= provenance.faces.length ||
      indices.has(source_face_index) ||
      typeof uuid !== 'string' ||
      liveChildren[source_face_index]?.toLowerCase() !== uuid.toLowerCase()
    )
      return invalid
    indices.add(source_face_index)
    map.set(occt_face_id, uuid.toLowerCase())
  }
  if (!map.size || new Set(map.values()).size !== map.size) return invalid
  return map
}

export function parseLiveReview(
  response: Record<string, unknown>,
  liveChildren: readonly string[]
) {
  const map = verifyLiveFaceMap(response.provenance, liveChildren)
  return map instanceof Error
    ? map
    : parseReviewReports(response.features, response.dfm, map)
}
