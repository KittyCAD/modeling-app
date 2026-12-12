import { generateLocalKclEdit } from '@src/lib/localModelingRuntime'

export type LocalKclEditResult =
  | { status: 'generated'; append: string }
  | { status: 'unsupported'; reason: string }
  | { status: 'unavailable'; reason: string }

const unsupportedReason =
  'The local model could not make one KCL edit from this request and selection.'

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
  try {
    signal?.throwIfAborted()
    const response = await generateLocalKclEdit(input, signal, onProgress)
    signal?.throwIfAborted()
    return interpretLocalKclEditResponse(response)
  } catch {
    return {
      status: 'unavailable',
      reason: 'The local model could not run. Check the connection and retry.',
    }
  }
}
