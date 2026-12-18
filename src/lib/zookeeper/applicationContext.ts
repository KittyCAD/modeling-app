import type { MlCopilotFile } from '@kittycad/lib'
import type { ReadonlySignal } from '@preact/signals-core'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import { isArray, isRecord } from '@src/lib/utils'

export interface TurnInstructions {
  instructions: string
  personalText?: string
  sketch?: SketchActivity
  sketchStep?: boolean
  onSent?: () => void
}

/** Inspection is repeatable. Only a sent prompt advances this view's history. */
export function createSketchTurnContext() {
  const sent = new WeakMap<ReadonlySignal<SketchActivity>, number>()
  return (view: ReadonlySignal<SketchActivity>) => {
    const current = view.peek()
    const last = sent.get(view) ?? 0
    const recent = current.recent.filter((step) => step.revision > last)
    if (!recent.length) return
    return {
      sketch: { ...current, recent },
      onSent() {
        sent.set(view, current.revision)
      },
    }
  }
}

type SentPreferences = Pick<
  TurnInstructions,
  'instructions' | 'personalText'
> & {
  conversationId: string
}

// A new socket has no session context, even when resuming the same conversation.
const sentPreferences = new WeakMap<EventTarget, SentPreferences>()

export function prepareSessionContext(
  socket: EventTarget,
  conversationId: string,
  settings: TurnInstructions,
  uploads: readonly MlCopilotFile[] = []
) {
  const previous = sentPreferences.get(socket)
  const { instructions, personalText } = settings
  const changed =
    previous?.conversationId !== conversationId ||
    previous.instructions !== instructions ||
    previous.personalText !== personalText
  return {
    files: instructionFiles(settings, uploads, changed),
    onSent: () => {
      sentPreferences.set(socket, {
        conversationId,
        instructions,
        personalText,
      })
      settings.onSent?.()
    },
  }
}

export function instructionFiles(
  { instructions, personalText, sketch, sketchStep }: TurnInstructions,
  uploads: readonly MlCopilotFile[] = [],
  includePreferences = true
): MlCopilotFile[] {
  const names = new Set(uploads.map((file) => file.name))
  function nameFor(stem: string, extension: string) {
    let name = stem + extension
    for (let n = 1; names.has(name); n++)
      name = stem + ' (' + n + ')' + extension
    return name
  }
  function markdown(stem: string, text: string): MlCopilotFile {
    return {
      name: nameFor(stem, '.md'),
      mimetype: 'text/markdown',
      metadata: { zds_instruction: stem + '.md', zds_scope: 'session' },
      data: Array.from(new TextEncoder().encode(text)),
    }
  }
  const files: MlCopilotFile[] = []
  // Replace both preferences together so disabling personal instructions clears them.
  if (includePreferences) {
    files.push(markdown('APP_USAGE', instructions))
    if (personalText) files.push(markdown('zookeeper', personalText))
  }
  if (sketch) {
    files.push({
      name: nameFor('SKETCH_ACTIVITY', '.json'),
      mimetype: 'application/json',
      metadata: {
        zds_event: 'sketch',
        ...(sketchStep && { zds_sketch_step: 'true' }),
      },
      data: Array.from(new TextEncoder().encode(JSON.stringify(sketch))),
    })
  }
  return files
}

export function isInstructionFile(file: MlCopilotFile): boolean {
  const instruction = file?.metadata?.zds_instruction
  return (
    instruction === 'APP_USAGE.md' ||
    instruction === 'zookeeper.md' ||
    file?.metadata?.zds_event === 'sketch'
  )
}

export function isSketchStep(files: unknown): boolean {
  return (
    isArray(files) &&
    files.some(
      (file) =>
        isRecord(file) &&
        isRecord(file.metadata) &&
        (file.metadata.zds_instruction === 'APP_USAGE.md' ||
          file.metadata.zds_event === 'sketch') &&
        file.metadata.zds_sketch_step === 'true'
    )
  )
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
