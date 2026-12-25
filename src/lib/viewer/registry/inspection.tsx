import { useSignals } from '@preact/signals-react/runtime'
import type { Signal } from 'plankton'
import type { EditorAreaContribution } from '@src/lib/editors/registry/contract'
import {
  editorMatchContext,
  matchesEditor,
  type EditorMatchContext,
} from '@src/lib/editors/matching'
import { Viewer } from '@src/lib/viewer/Viewer'
import { ViewerError } from '@src/lib/viewer/ViewerError'
import type { SceneSource } from '@src/lib/viewer/registry/contract'

/** A preview owns its scene through the binding host, independently of any
 * other Area inspecting the same document. */
export function inspection(sources: Signal<readonly SceneSource[]>) {
  const conflict = new Error('Multiple scene sources match this file.')
  function sourceFor(input: EditorMatchContext) {
    const matches = sources.value.filter((source) => source.matches(input))
    return matches.length > 1 ? conflict : matches[0]
  }
  const bind: EditorAreaContribution['bind'] = (host) => {
    const source = sourceFor(editorMatchContext(host.editor))
    if (!source) return new Error('No scene source matches this file.')
    if (source instanceof Error) return source
    const context = source.open(host)
    if (context instanceof Error) return context
    return function Inspection({ presentationLifetime }) {
      useSignals()
      const problem = context.error?.value
      return (
        <Viewer context={context} presentationLifetime={presentationLifetime}>
          {problem && <ViewerError message={problem.message} />}
        </Viewer>
      )
    }
  }
  return {
    matches: (input: EditorMatchContext) =>
      sources.value.some((source) => source.matches(input)),
    bindingKey: sourceFor,
    bind,
  }
}

/** Keep the chosen Area's identity and use inspection only where its native
 * tools don't apply. Unnamed buffers retain the Area's usual binding. */
export function withScenePreview(
  area: EditorAreaContribution,
  sources: Signal<readonly SceneSource[]>
): EditorAreaContribution {
  const preview = inspection(sources)
  const native = (input: EditorMatchContext) =>
    !input.src || matchesEditor(area.matches, input)
  return {
    ...area,
    matches: (input) => native(input) || preview.matches(input),
    bindingKey: (input) =>
      native(input)
        ? (area.bindingKey?.(input) ?? area)
        : preview.bindingKey(input),
    bind: (host) =>
      native(editorMatchContext(host.editor))
        ? area.bind(host)
        : preview.bind(host),
  }
}
