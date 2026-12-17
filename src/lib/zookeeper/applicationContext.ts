import { isRecord } from '@src/lib/utils'

/** Only wire messages carry this suffix. Keep the original first line for clients
 * that derive titles on the server, and delimit JSON independently of its text. */
const marker = '\n\n<zds-context version="1">\n'
const end = '\n</zds-context>'

export function withApplicationContext(
  prompt: string,
  context: {
    instructions: string
    mode: string
    workspace?: unknown
  }
): string {
  const json = JSON.stringify(context).replaceAll('<', '\\u003c')
  return prompt + marker + json + end
}

export function visiblePrompt(content: string) {
  const index = content.lastIndexOf(marker)
  if (index < 0 || !content.endsWith(end)) return content
  try {
    const data: unknown = JSON.parse(
      content.slice(index + marker.length, -end.length)
    )
    if (
      isRecord(data) &&
      typeof data.instructions === 'string' &&
      (data.mode === 'append' ||
        data.mode === 'replace' ||
        data.mode === 'default')
    )
      return content.slice(0, index)
  } catch {
    // A user may paste an example of the context markup in a prompt.
  }
  return content
}
