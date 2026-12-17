import type { Client } from '@kittycad/lib'
import * as Schema from 'effect/Schema'

export const recipes = [
  { id: 'design', label: 'Build a configurator', method: 'Local' },
  { id: 'convert', label: 'Convert STEP to STL', method: 'POST' },
  { id: 'mass', label: 'Calculate mass', method: 'POST' },
  { id: 'volume', label: 'Measure volume', method: 'POST' },
  { id: 'account', label: 'Check my connection', method: 'GET' },
  { id: 'export', label: 'Generate and export KCL', method: 'CLI' },
] as const
export type Recipe = (typeof recipes)[number]
export type Endpoint = Exclude<Recipe['id'], 'export' | 'design'>

export function endpoint(id: Endpoint, density: number) {
  switch (id) {
    case 'account':
      return '/user'
    case 'convert':
      return '/file/conversion/step/stl'
    case 'volume':
      return '/file/volume?src_format=step&output_unit=cm3'
    case 'mass':
      return (
        '/file/mass?' +
        new URLSearchParams({
          src_format: 'step',
          material_density: String(density),
          material_density_unit: 'kg:m3',
          output_unit: 'kg',
        }).toString()
      )
  }
}

// Show the useful fields without exposing a profile or printing base64 geometry.
const responseFields = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.String),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  mass: Schema.optional(Schema.NullOr(Schema.Number)),
  volume: Schema.optional(Schema.NullOr(Schema.Number)),
  output_unit: Schema.optional(Schema.String),
  outputs: Schema.optional(
    Schema.NullOr(Schema.Record({ key: Schema.String, value: Schema.String }))
  ),
})

export interface Result {
  status: number
  summary: string
  json: string
  stl?: ArrayBuffer
  pending?: string
}

function formatResponse(
  id: Endpoint,
  status: number,
  body: unknown
): Result | Error {
  const {
    id: callId,
    name,
    status: state,
    error,
    mass,
    volume,
    output_unit,
    outputs,
  } = Schema.decodeUnknownSync(responseFields)(body)
  if (id === 'account')
    return {
      status,
      summary: 'Connected to Zoo',
      json: JSON.stringify({ id: callId, name }, null, 2),
    }
  const fields = { id: callId, status: state }
  const json = JSON.stringify(fields, null, 2)
  if (state === 'failed' || error)
    return new Error(
      'Zoo could not process this model. Check that the STEP file contains a valid solid.'
    )
  if (state === 'queued' || state === 'uploaded' || state === 'in_progress')
    return { status, summary: 'Processing on Zoo', pending: callId, json }
  if (id === 'convert') {
    const data = Object.entries(outputs ?? {}).find(([key]) =>
      /\.stl$/i.test(key)
    )
    if (!data) return new Error('No STL was returned for this file.')
    const bytes = Uint8Array.from(atob(data[1]), (c) => c.charCodeAt(0))
    return {
      status,
      summary: 'STL ready',
      stl: bytes.buffer,
      json: JSON.stringify(
        { ...fields, outputs: { [data[0]]: bytes.byteLength + ' bytes' } },
        null,
        2
      ),
    }
  }
  const value = id === 'mass' ? mass : volume
  if (value == null || !Number.isFinite(value))
    return new Error(
      'Zoo returned no measurement. Check that the file contains a solid.'
    )
  const unit = output_unit ?? (id === 'mass' ? 'kg' : 'cm3')
  return {
    status,
    summary:
      value.toLocaleString(undefined, { maximumSignificantDigits: 7 }) +
      ' ' +
      unit,
    json: JSON.stringify(
      { ...fields, [id]: value, output_unit: unit },
      null,
      2
    ),
  }
}

export async function runRecipe(
  client: Client,
  id: Endpoint,
  density: number,
  file: Blob,
  operation?: string
): Promise<Result | Error> {
  const upload = !operation && id !== 'account'
  if (upload && !file.size) return new Error('Choose a nonempty STEP file.')
  if (id === 'mass' && (!Number.isFinite(density) || density <= 0))
    return new Error('Enter a positive material density.')
  const path = operation
    ? '/async/operations/' + encodeURIComponent(operation)
    : endpoint(id, density)
  const headers = new Headers()
  if (client.token) headers.set('Authorization', 'Bearer ' + client.token)
  if (upload) headers.set('Content-Type', 'application/octet-stream')
  if (!client.fetch || !client.baseUrl)
    return new Error('The Zoo API is unavailable.')
  // Send original bytes and retain the HTTP status, which the SDK normally discards.
  const response = await client.fetch(client.baseUrl + path, {
    method: upload ? 'POST' : 'GET',
    headers,
    body: upload ? file : undefined,
    redirect: 'error',
  })
  if (!response.ok) {
    const tips: Record<number, string> = {
      401: 'Sign in again to check your Zoo session.',
      402: 'Check your API credit balance.',
      403: 'This account does not have access to this operation.',
      413: 'Choose a smaller STEP file.',
      429: 'Too many requests. Wait a moment and retry.',
    }
    const reason =
      tips[response.status] ??
      (response.status >= 500
        ? 'Zoo could not process this request. Try again later.'
        : 'Check your file and request parameters.')
    return new Error('HTTP ' + response.status + '. ' + reason)
  }
  try {
    return formatResponse(id, response.status, await response.json())
  } catch {
    return new Error('The response was incomplete or unreadable.')
  }
}
