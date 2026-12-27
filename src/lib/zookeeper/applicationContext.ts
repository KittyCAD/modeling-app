import type { MlCopilotFile } from '@kittycad/lib'
import { isRecord } from '@src/lib/utils'

export interface TurnInstructions {
  instructions: string
  personalText?: string
}

export function instructionFiles(
  { instructions, personalText }: TurnInstructions,
  uploads: readonly MlCopilotFile[] = []
): MlCopilotFile[] {
  const names = new Set(uploads.map((file) => file.name))
  function markdown(stem: string, text: string): MlCopilotFile {
    const original = stem + '.md'
    let name = original
    for (let n = 1; names.has(name); n++) name = stem + ' (' + n + ').md'
    return {
      name,
      mimetype: 'text/markdown',
      metadata: { zds_instruction: original },
      data: Array.from(new TextEncoder().encode(text)),
    }
  }
  const files = [markdown('APP_USAGE', instructions)]
  if (personalText) files.push(markdown('zookeeper', personalText))
  return files
}

export function isInstructionFile(file: MlCopilotFile): boolean {
  const instruction = file?.metadata?.zds_instruction
  return instruction === 'APP_USAGE.md' || instruction === 'zookeeper.md'
}

// Conversations saved by older clients used a JSON suffix in the prompt.
const marker = '\n\n<zds-context version="1">\n'
const end = '\n</zds-context>'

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
