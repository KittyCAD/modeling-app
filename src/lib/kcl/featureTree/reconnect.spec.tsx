import { computed, signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { executeBracketProject } from '@src/lib/kcl/featureTree/testFixtures'
import { FeatureTreeEditorView } from '@src/lib/kcl/featureTree/FeatureTreeEditorView'
import { observeFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'

it('keeps the last module tree expandable while its Modeling scene reconnects', async () => {
  const { code, ast, result } = await executeBracketProject(
    await buildModelingMachineInput()
  )
  const view = modelingTestContext()
  const scene = signal<typeof view.resource | undefined>(view.resource)
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene,
    execution: view.areaState,
  })
  const runtime = view.resource.runtime
  runtime.ast.value = ast
  runtime.state.value = result
  runtime.sources.value = {
    src: '/main.kcl',
    files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
  }
  const presentation = () => <p>Connected Modeling view</p>
  const mounted = render(
    <FeatureTreeEditorView
      context={{
        modelingOpen: signal(true),
        openModeling: () => {},
        surface: signal({
          execution: execution.state,
          fileOperations: view.context.fileOperations,
          tree: computed(() => (scene.value ? presentation : undefined)),
        }),
      }}
    />
  )
  try {
    expect(screen.getByText('Connected Modeling view')).toBeVisible()
    act(() => {
      scene.value = undefined
    })
    // Going offline must show the saved rows immediately, without a module download.
    expect(screen.queryByRole('button', { name: 'Open Modeling' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Extrude' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'size Function definition' })
    ).toBeDisabled()
    const caret = screen.getByRole('button', {
      name: /bracket/i,
      expanded: true,
    })
    fireEvent.click(caret)
    expect(screen.queryByRole('button', { name: 'Extrude' })).toBeNull()
    fireEvent.click(caret)
    expect(screen.getByRole('button', { name: 'Extrude' })).toBeDisabled()
    fireEvent.click(
      screen.getByRole('button', { name: 'Sketch', expanded: false })
    )
    expect(screen.getByRole('button', { name: 'Circle' })).toBeDisabled()
    act(() => {
      scene.value = view.resource
    })
    expect(screen.getByText('Connected Modeling view')).toBeVisible()
  } finally {
    mounted.unmount()
    execution.dispose()
    view.dispose()
  }
})
