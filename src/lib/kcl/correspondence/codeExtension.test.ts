import { expect, it, vi } from 'vitest'
import { StateEffect, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { signal } from '@preact/signals-core'
import { correspondenceCodeExtension } from '@src/lib/kcl/correspondence/codeExtension'
import { testCorrespondenceBridge as createCorrespondenceBridge } from '@src/lib/kcl/correspondence/testBridge'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { createExecutorOutput } from '@src/lib/executors/output'
import type { SceneSelection } from '@src/lib/kcl/scene/selection'

it('decorates code without moving its cursor or echoing a pick, but accepts intentional Code selection', async () => {
  const model = modelingTestContext(),
    bridge = createCorrespondenceBridge()
  model.editor.dispatch({
    changes: {
      from: 0,
      to: model.editor.state.doc.length,
      insert: '😀123456' + 'a'.repeat(10) + 'b'.repeat(64),
    },
  })
  model.context.executor = {
    ...model.context.executor,
    output: signal(
      createExecutorOutput({
        contents: model.editor.contents.peek(),
        src: '/main.kcl',
        running: false,
      })
    ),
  }
  model.resource.runtime.state.value.artifactGraph.set('segment', {
    type: 'segment',
    id: 'segment',
    pathId: 'path',
    edgeIds: [],
    commonSurfaceIds: [],
    codeRef: { range: [10, 20, 0], pathToNode: [], nodePath: { steps: [] } },
  })
  model.resource.runtime.state.value.artifactGraph.set('other', {
    type: 'segment',
    id: 'other',
    pathId: 'path',
    edgeIds: [],
    commonSurfaceIds: [],
    codeRef: { range: [25, 35, 0], pathToNode: [], nodePath: { steps: [] } },
  })
  bridge.registerModel({ id: Symbol(), context: model.context })
  const view = new EditorView({ doc: model.editor.contents.peek() })
  const instance = {
    id: Symbol(),
    editor: model.editor,
    element: signal<HTMLElement | undefined>(view.dom),
    codeView: signal<EditorView | undefined>(view),
  }
  view.dispatch({
    effects: StateEffect.appendConfig.of(
      correspondenceCodeExtension(
        {
          instance,
          editor: model.editor,
          view,
          onDispose: () => {},
        },
        bridge.registrations
      )
    ),
  })
  const values = signal<readonly SceneSelection[]>([])
  const picking = model.resource.selection.beginPicking({
    arguments: [
      {
        id: 'profiles',
        filter: ['curve'],
        multiple: true,
        value: values,
        accepts: (entity) => entity.type === 'segment',
        setValue: (next) => {
          values.value = next
        },
      },
    ],
  })
  if (picking instanceof Error) throw picking
  picking.activate('profiles')
  try {
    model.resource.selection.offer([
      {
        model: model.resource.selection.model.peek()!,
        reference: { type: 'segment', path_id: 'path', segment_id: 'segment' },
      },
    ])
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(view.state.selection.main.head).toBe(0)
    expect(
      view.dom.querySelector('.cm-geometry-correspondence')?.textContent
    ).toBe('a'.repeat(10))
    values.value = []
    // Programmatic cursor changes must not become command-input intent.
    view.dispatch({ selection: { anchor: 12 } })
    expect(values.peek()).toEqual([])
    view.dispatch({
      selection: { anchor: 8 },
      annotations: Transaction.userEvent.of('select.pointer'),
    })
    expect(values.peek().map((item) => item.reference)).toEqual([
      { type: 'segment', path_id: 'path', segment_id: 'segment' },
    ])
    const original = values.peek()
    const mouseDown = () => {
      // Drive the pointer transactions explicitly because this DOM has no text layout.
      const event = new MouseEvent('mousedown', { button: 0, cancelable: true })
      event.preventDefault()
      view.contentDOM.dispatchEvent(event)
    }
    const selectPointer = (anchor: number, head = anchor) =>
      view.dispatch({
        selection: { anchor, head },
        userEvent: 'select.pointer',
      })
    const mouseUp = () => document.dispatchEvent(new MouseEvent('mouseup'))
    mouseDown()
    selectPointer(26)
    expect(values.peek()).toBe(original)
    selectPointer(26, 8)
    mouseUp()
    await vi.waitFor(() => expect(bridge.error.peek()).toBeInstanceOf(Error))
    expect(values.peek()).toBe(original)

    mouseDown()
    selectPointer(26)
    expect(values.peek()).toBe(original)
    mouseUp()
    await vi.waitFor(() =>
      expect(values.peek().map((item) => item.reference)).toEqual([
        { type: 'segment', path_id: 'path', segment_id: 'other' },
      ])
    )
    expect(model.resource.selection.selected.peek()).toEqual([])
  } finally {
    picking.close()
    view.destroy()
    bridge.dispose()
    model.dispose()
  }
})

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
