import { EditorState } from '@codemirror/state'
import {
  EditorView,
  highlightSpecialChars,
  lineNumbers,
} from '@codemirror/view'
import { kcl } from '@kittycad/codemirror-lang-kcl'
import { editorKclHighlight } from '@src/editor/plugins/theme'
import { editorAppearance } from '@src/editor/plugins/theme/appearance'
import { CodeMirrorView } from '@src/lib/editors/CodeMirrorView'
import { useEffect, useRef, useState } from 'react'

export function FollowEditor({ path, code }: { path: string; code: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-1 text-1">
      <div
        data-testid="follow-zookeeper-editor-header"
        className="shrink-0 bg-ml-green px-2 py-2 text-center text-xs text-chalkboard-100"
      >
        <strong className="block truncate">{path}</strong>
        <span>Read only</span>
      </div>
      <FollowCode key={path} code={code} />
    </div>
  )
}

function FollowCode({ code }: { code: string }) {
  const [view, setView] = useState<EditorView>()
  const initial = useRef(code)
  useEffect(() => {
    const editor = new EditorView({
      doc: initial.current,
      extensions: [
        kcl(),
        editorAppearance(),
        editorKclHighlight,
        lineNumbers(),
        highlightSpecialChars(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({
          'aria-label': 'ZooKeeper code preview',
        }),
      ],
    })
    setView(editor)
    return () => editor.destroy()
  }, [])
  useEffect(() => {
    initial.current = code
    if (view && view.state.doc.toString() !== code) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: code },
      })
    }
  }, [code, view])
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden pr-1">
      {view && <CodeMirrorView view={view} active />}
    </div>
  )
}
