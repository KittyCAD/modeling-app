import { EditorView } from '@codemirror/view'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { expect, it, assert } from 'vitest'
import { CodeArea } from '@src/lib/editors/CodeMirrorView'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { MachineModelingView } from '@src/lib/kcl/machine/View'
import { createSelectionFromArtifacts } from '@src/lib/testHelpers'

it('previews a draft in the Text Editor and restores the unchanged document on cancel', async () => {
  const source = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle1 = circle(center = [0, 0], start = [10, 0])
}
region001 = region(segments = [profile.circle1])`
  const view = await openMachineTestView('streamed', source)
  const code = new EditorView({ doc: source })
  const { owner, behavior } = view
  try {
    const graph = view.native.state.peek().artifactGraph
    const region = [...graph.values()].findLast((item) => item.type === 'path')
    assert(region)
    const command = owner.commandDefinitions
      .peek()
      .find((item) => item.name === 'Extrude')
    assert(command)
    owner.commands.send({ type: 'Open' })
    owner.commands.send({
      type: 'Select command',
      data: {
        command,
        argDefaultValues: {
          sketches: createSelectionFromArtifacts([region], graph),
        },
      },
    })
    await act(async () => {
      render(
        <>
          <CodeArea
            editor={behavior.editor}
            view={code}
            active
            isPreviewTarget={() => false}
          />
          <MachineModelingView
            owner={owner}
            context={{ ...behavior, openCodePreview: () => code }}
          />
        </>
      )
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Preview code' }))
    await waitFor(() =>
      expect(screen.getByTestId('code-changes-diff')).toHaveTextContent(
        'extrude('
      )
    )
    const length = EditorView.findFromDOM(
      screen.getByRole('textbox', { name: /^Length$/i })
    )
    assert(length)
    act(() =>
      length.dispatch({
        changes: { from: 0, to: length.state.doc.length, insert: '73mm' },
      })
    )
    await waitFor(() =>
      expect(screen.getByTestId('code-changes-diff')).toHaveTextContent(
        'length = 73mm'
      )
    )
    expect(behavior.editor.contents.peek()).toBe(source)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByTestId('code-changes-diff')).toBeNull()
    )
    expect(code.state.doc.toString()).toBe(source)
    expect(behavior.editor.contents.peek()).toBe(source)
  } finally {
    cleanup()
    code.destroy()
    await view.dispose()
  }
})
