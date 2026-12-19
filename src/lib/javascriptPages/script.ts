import {
  parseComposition,
  type Composition,
} from '@src/lib/javascriptPages/composition'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'

export const isPageScript = (path: string) => /\.m?js$/i.test(path)
export type PageScriptInput = { entry: string; modules: Map<string, string> }
export type PageBlock =
  | { heading: string }
  | { text: string }
  | { scene: Composition }
export type ScriptPage = {
  title?: string
  assembly?: string
  blocks: PageBlock[]
}

export function parsePage(value: unknown): ScriptPage | Error {
  if (!isRecord(value) || !isArray(value.blocks) || !value.blocks.length)
    return new Error(
      'Add content with page.heading(), page.text(), or page.scene().'
    )
  if (value.title !== undefined && typeof value.title !== 'string')
    return new Error('page.title() expects text.')
  if (
    value.assembly !== undefined &&
    (typeof value.assembly !== 'string' ||
      !/^(?!\/)[^:\\\n\r]+\.kcl$/i.test(value.assembly))
  )
    return new Error(
      'page.assembly() expects a KCL filename relative to the page.'
    )
  const blocks: PageBlock[] = []
  for (const block of value.blocks) {
    if (!isRecord(block)) return new Error('Invalid page block.')
    if (typeof block.heading === 'string')
      blocks.push({ heading: block.heading })
    else if (typeof block.text === 'string') blocks.push({ text: block.text })
    else if ('scene' in block) {
      if (!value.assembly)
        return new Error(
          'Set page.assembly() to the KCL file used by the scenes.'
        )
      const scene = parseComposition(block.scene)
      if (isErr(scene)) return new Error('page.scene(): ' + scene.message)
      blocks.push({ scene })
    } else return new Error('page.heading() and page.text() expect strings.')
  }
  return { title: value.title, assembly: value.assembly, blocks }
}

export function runPageScript(
  input: PageScriptInput,
  signal: AbortSignal
): Promise<ScriptPage | Error> {
  signal.throwIfAborted()
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./page.worker.ts', import.meta.url), {
      type: 'module',
    })
    const finish = (result: ScriptPage | Error) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker.terminate()
      resolve(result)
    }
    const cancel = () =>
      finish(new Error('JavaScript page execution was cancelled.'))
    const timer = setTimeout(
      () => finish(new Error('JavaScript page execution timed out.')),
      15000
    )
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = (event) =>
      finish(
        new Error(
          event.message || 'Could not start the JavaScript page executor.'
        )
      )
    worker.onmessage = ({
      data,
    }: MessageEvent<{ json: string } | { error: string }>) => {
      try {
        finish(
          'error' in data
            ? new Error(data.error)
            : parsePage(JSON.parse(data.json))
        )
      } catch (cause) {
        finish(isErr(cause) ? cause : new Error(String(cause)))
      }
    }
    worker.postMessage(input)
  })
}
