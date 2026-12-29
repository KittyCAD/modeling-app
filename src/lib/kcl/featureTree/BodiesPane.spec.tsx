import { signal } from '@preact/signals-core'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { addDelete, addHide } from '@src/lang/modifyAst/transforms'
import { assertParse, recast } from '@src/lang/wasm'
import { BodiesContents } from '@src/lib/kcl/featureTree/BodiesPane'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

vi.mock('@src/lib/boot', () => ({ useSingletons: vi.fn() }))
vi.mock('@src/lib/commandBarConfigs/modelingCommandStdLibCommands', () => ({
  STD_LIB_COMMANDS: {},
}))

it.each(['solid', 'back'])(
  'uses the middle call for Hide and Delete when the last call is named %s',
  async (sibling) => {
    const { instance, rustContext } = await buildTheWorldAndNoEngineConnection()
    const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
// Ø10 mm
fn spacer(x) {
  profile = sketch(on = XY) {
    circle(center = [x, 0mm], start = [x + 5mm, 0mm])
  }
  solid = extrude(region(point = [x, 0mm], sketch = profile), length = 5mm)
  return solid
}
front = spacer(x = -16mm)
center = spacer(x = 0mm)
${sibling} = spacer(x = 16mm)
`
    const ast = assertParse(code, instance)
    const state = await enginelessExecutor(ast, rustContext, false)
    const { artifactGraph } = state
    const send = vi.fn()
    const host = {
      actor: { send },
      send: vi.fn(),
      readOnly: false,
      context: {
        selectionRanges: { graphSelections: [], otherSelections: [] },
      },
      kclManager: {
        code,
        ast,
        artifactGraph,
        execStateSignal: signal(state),
        editorState: { selection: { main: { from: 0, to: 0 } } },
      },
    } as unknown as ComponentProps<typeof BodiesContents>['host']
    render(<BodiesContents host={host} />)
    fireEvent.click(screen.getAllByTestId('feature-tree-visibility-toggle')[1])
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Body 2' }))
    fireEvent.click(await screen.findByTestId('context-menu-delete'))
    expect(send.mock.calls.map(([event]) => event.type)).toEqual([
      'Hide',
      'Delete',
    ])
    const edits = [addHide, addDelete].map((apply, i) => {
      const objects = send.mock.calls[i][0].data.objects
      const edit = apply({
        ast,
        artifactGraph,
        objects,
        wasmInstance: instance,
      })
      if (edit instanceof Error) throw edit
      const result = recast(edit.modifiedAst, instance)
      if (result instanceof Error) throw result
      return result.trim().split('\n').at(-1)
    })
    expect(edits).toEqual([
      expect.stringContaining('hide(center)'),
      'delete(center)',
    ])
  }
)
