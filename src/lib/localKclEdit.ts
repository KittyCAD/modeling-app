import {
  generateLocalKclEdit,
  preloadLocalKclModel,
} from '@src/lib/localModelingRuntime'
import {
  isLocalKclColorCandidate,
  mentionsColor,
  requestedColor,
  requestedDimension,
  writtenDimensions,
} from '@src/lib/localKclIntent'

export type LocalKclEditResult =
  | { status: 'generated'; append: string }
  | { status: 'unsupported'; reason: string }
  | { status: 'unavailable'; reason: string }

export { preloadLocalKclModel }

const unsupportedReason =
  'The local model could not make one KCL edit from this request and selection.'

function selectedColorBody(selection: string): string | undefined {
  if (/Selected (Edge|Profile):/i.test(selection)) return undefined
  const references = [...selection.matchAll(/Selected Body:\s*([^;\n]+)/g)].map(
    ([, body]) => body.trim()
  )
  if (!references.every((body) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(body)))
    return undefined
  const bodies = new Set(references)
  return bodies.size === 1 ? [...bodies][0] : undefined
}

function editMatchesRequest(
  input: { selection: string; prompt: string },
  append: string
): boolean {
  const color = requestedColor(input.prompt)
  if (color !== undefined) {
    const body = selectedColorBody(input.selection)
    const match =
      /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*appearance\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*color\s*=\s*(["'])(#[0-9a-fA-F]{6})\2\s*\)\s*$/.exec(
        append
      )
    if (!isLocalKclColorCandidate(input.prompt) || !body || !match) return false
    return match[1] === body && match[3].toUpperCase() === color
  }
  if (mentionsColor(input.prompt)) return false
  const dimension = requestedDimension(input.prompt)
  const written = writtenDimensions(append)
  return (
    dimension !== undefined && written.length === 1 && written[0] === dimension
  )
}

export function interpretLocalKclEditResponse(
  response: string
): LocalKclEditResult {
  let value: unknown
  try {
    value = JSON.parse(response)
  } catch {
    return {
      status: 'unavailable',
      reason: 'The local model returned invalid JSON.',
    }
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.keys(value).length !== 1 ||
    !('append' in value) ||
    typeof value.append !== 'string'
  ) {
    return {
      status: 'unavailable',
      reason: 'The local model returned an invalid KCL edit.',
    }
  }
  const append = value.append.trim()
  if (!append) return { status: 'unsupported', reason: unsupportedReason }
  if (append.length > 1_000) {
    return {
      status: 'unavailable',
      reason: 'The proposed KCL edit is too large.',
    }
  }
  return { status: 'generated', append }
}

export async function suggestLocalKclEdit(
  input: { code: string; selection: string; prompt: string },
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<LocalKclEditResult> {
  if (
    !input.prompt.trim() ||
    input.code.length > 5_000 ||
    input.selection.length > 1_000
  ) {
    return {
      status: 'unavailable',
      reason:
        'This local pilot needs a short request and a KCL file under 5,000 characters.',
    }
  }
  if (
    requestedColor(input.prompt) !== undefined &&
    (!isLocalKclColorCandidate(input.prompt) ||
      !selectedColorBody(input.selection))
  )
    return { status: 'unsupported', reason: unsupportedReason }
  try {
    signal?.throwIfAborted()
    const response = await generateLocalKclEdit(input, signal, onProgress)
    signal?.throwIfAborted()
    const result = interpretLocalKclEditResponse(response)
    return result.status === 'generated' &&
      !editMatchesRequest(input, result.append)
      ? { status: 'unsupported', reason: unsupportedReason }
      : result
  } catch {
    return {
      status: 'unavailable',
      reason: 'The local model could not run. Check the connection and retry.',
    }
  }
}
