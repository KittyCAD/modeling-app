import type { Editor } from '@src/lib/editors/registry/contract'
import type { Rule } from '@src/lib/personalPlugins/quality'

/** Bind feedback to an editor instance. A detached chat or another opening of the
 * same path must never borrow observations from the current project. */
const active = new WeakMap<Editor, Set<() => Rule[]>>()
export function registerPluginFeedback(editor: Editor, read: () => Rule[]) {
  const readers = active.get(editor) ?? new Set()
  readers.add(read)
  active.set(editor, readers)
  return () => {
    readers.delete(read)
    if (!readers.size) active.delete(editor)
  }
}
export function pluginFeedback(editor: Editor | undefined, source: string) {
  if (!editor || editor.signal.aborted || editor.contents.peek() !== source)
    return
  const readers = active.get(editor)
  if (!readers) return
  return [...new Set([...readers].flatMap((read) => read()))]
}
