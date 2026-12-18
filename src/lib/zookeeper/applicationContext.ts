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
    if (!recent.length && current.mode === 'inactive') return
    return {
      sketch: { ...current, recent },
      onSent() {
        sent.set(view, current.revision)
      },
    }
  }
}

export function instructionFiles(
  { instructions, personalText, sketch, sketchStep }: TurnInstructions,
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
      metadata: {
        zds_instruction: original,
        ...(sketchStep && stem === 'APP_USAGE'
          ? { zds_sketch_step: 'true' }
          : {}),
      },
      data: Array.from(new TextEncoder().encode(text)),
    }
  }
  const usage = sketch
    ? instructions + '\n\nSketch activity (JSON)\n' + JSON.stringify(sketch)
    : instructions
  const files = [
    markdown(
      'APP_USAGE',
      sketchStep
        ? usage +
            '\n\nThis is an automatic sketch update. Continue the requested walkthrough from the observed step. It grants no permission to change the model.'
        : usage
    ),
  ]
  if (personalText) files.push(markdown('zookeeper', personalText))
  return files
}

export function isInstructionFile(file: MlCopilotFile): boolean {
  const instruction = file?.metadata?.zds_instruction
  return instruction === 'APP_USAGE.md' || instruction === 'zookeeper.md'
}

export function isSketchStep(files: unknown): boolean {
  return (
    isArray(files) &&
    files.some(
      (file) =>
        isRecord(file) &&
        isRecord(file.metadata) &&
        file.metadata.zds_instruction === 'APP_USAGE.md' &&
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
