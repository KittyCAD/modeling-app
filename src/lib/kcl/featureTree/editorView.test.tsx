import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import {
  createFeatureTreeArea,
  type ModelingFeatureTreeProps,
} from '@src/lib/kcl/featureTree/editorView'
import { observeFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { act, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/kcl/featureTree/FeatureTreeMenu', () => ({
  FeatureTreeMenu: ({ choose }: { choose: (name: string) => void }) => (
    <button onClick={() => choose('Import')}>Feature Tree menu</button>
  ),
}))
vi.mock('@src/lib/kcl/featureTree/FeatureTreeRows', () => ({
  FeatureTreeRows: () => null,
}))

it('keeps same-document Feature Tree tabs attached to their own Modeling executions', async () => {
  const first = modelingTestContext()
  const second = modelingTestContext()
  const instance = (): EditorAreaGroup => ({
    id: Symbol(),
    editor: first.editor,
    element: signal(undefined),
    codeView: signal(undefined),
  })
  const left = instance()
  const right = instance()
  const duplicate = instance()
  const rightTarget = signal(duplicate)
  const openModeling = vi.fn()
  const modelingOpen = signal(true)
  const mode = createFeatureTreeArea(
    openModeling,
    modelingOpen,
    (view) => (view === right ? rightTarget.value : view),
    vi.fn()
  )
  const bind = (view: EditorAreaGroup) => {
    const Bound = mode.view.bind({
      instance: view,
      editor: view.editor,
      onDispose: () => {},
    })
    if (Bound instanceof Error) throw Bound
    return <Bound instance={view} editor={view.editor} active />
  }
  function Tree({ execution, openModeling }: ModelingFeatureTreeProps) {
    useSignals()
    return (
      <button onClick={openModeling}>
        {execution.value.displayed?.sources.src}
      </button>
    )
  }
  function observe(view: typeof first) {
    return observeFeatureTreeExecution({
      editor: first.editor,
      scene: view.context.session.resource,
      execution: view.areaState,
    })
  }
  const leftExecution = observe(first)
  const rightExecution = observe(second)
  const publish = (view: typeof first, src: string) => {
    view.resource.runtime.sources.value = {
      src,
      files: new Map([
        [src, new TextEncoder().encode(first.editor.contents.peek())],
      ]),
    }
  }
  publish(first, 'first.kcl')
  publish(second, 'second.kcl')
  const activateLeft = vi.fn()
  const activateDuplicate = vi.fn()
  const stopLeft = mode.attach(left, {
    execution: leftExecution.state,
    activateCommands: signal(activateLeft),
    fileOperations: first.context.fileOperations,
    tree: signal(Tree),
  })
  const stopRight = mode.attach(duplicate, {
    execution: rightExecution.state,
    activateCommands: signal(activateDuplicate),
    fileOperations: second.context.fileOperations,
    tree: signal(Tree),
  })
  const mounted = render(
    <>
      <section aria-label="First tab">{bind(left)}</section>
      <section aria-label="Second tab">{bind(right)}</section>
    </>
  )
  try {
    await act(() => vi.dynamicImportSettled())
    const firstTab = within(screen.getByRole('region', { name: 'First tab' }))
    const secondTab = within(screen.getByRole('region', { name: 'Second tab' }))
    expect(firstTab.getByText('first.kcl')).toBeVisible()
    expect(secondTab.getByText('second.kcl')).toBeVisible()

    const menu = { name: 'Feature Tree menu' }
    secondTab.getByRole('button', menu).click()
    expect(activateDuplicate).toHaveBeenCalledOnce()
    expect(activateLeft).not.toHaveBeenCalled()

    act(() => {
      second.areaState.value = { ...second.areaState.value, running: true }
    })
    expect(secondTab.queryByRole('button', menu)).toBeNull()
    expect(firstTab.getByRole('button', menu)).toBeVisible()
    act(() => {
      second.areaState.value = { ...second.areaState.value, running: false }
    })
    expect(secondTab.getByRole('button', menu)).toBeVisible()
    act(() => publish(second, 'rerendered.kcl'))
    expect(firstTab.getByText('first.kcl')).toBeVisible()
    expect(secondTab.getByText('rerendered.kcl')).toBeVisible()

    secondTab.getByRole('button', { name: 'rerendered.kcl' }).click()
    expect(openModeling).toHaveBeenLastCalledWith(duplicate)

    act(stopLeft)
    expect(firstTab.queryByRole('button', { name: 'Open Modeling' })).toBeNull()
    act(() => {
      modelingOpen.value = false
    })
    firstTab.getByRole('button', { name: 'Open Modeling' }).click()
    expect(openModeling).toHaveBeenLastCalledWith(left)
    act(() => {
      modelingOpen.value = true
    })
    expect(firstTab.queryByRole('button', { name: 'Open Modeling' })).toBeNull()
    expect(secondTab.getByText('rerendered.kcl')).toBeVisible()

    act(() => {
      rightTarget.value = right
    })
    expect(secondTab.queryByRole('button', menu)).toBeNull()
    expect(
      secondTab.queryByRole('button', { name: 'Open Modeling' })
    ).toBeNull()
    act(() => {
      modelingOpen.value = false
    })
    secondTab.getByRole('button', { name: 'Open Modeling' }).click()
    expect(openModeling).toHaveBeenLastCalledWith(right)
  } finally {
    mounted.unmount()
    stopLeft()
    stopRight()
    leftExecution.dispose()
    rightExecution.dispose()
    first.dispose()
    second.dispose()
  }
})
