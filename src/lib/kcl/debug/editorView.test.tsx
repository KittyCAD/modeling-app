import { signal } from '@preact/signals-core'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { createDebugEditorView } from '@src/lib/kcl/debug/editorView'
import type { ModelingBehaviorPresentation } from '@src/lib/kcl/modeling/behavior'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { expect, it, vi } from 'vitest'

it('routes Debug to the Modeling owner of each tab even when they show the same document', () => {
  const fixture = modelingTestContext()
  const tab = (): EditorViewInstance => ({
    id: Symbol(),
    editor: fixture.editor,
    element: signal(undefined),
    codeView: signal(undefined),
  })
  const left = tab()
  const right = tab()
  const enabled = signal(true)
  const openModeling = vi.fn()
  const debug = createDebugEditorView(() => enabled.value, openModeling)
  const presentation = (label: string) => ({
    presentation: signal<ModelingBehaviorPresentation | undefined>({
      Component: () => null,
      Debug: () => <p>{label}</p>,
      pickingEnabled: signal(true),
      attachCommands: () => () => {},
    }),
  })
  function bind(instance: EditorViewInstance) {
    const Bound = debug.contribution.bind({
      instance,
      editor: fixture.editor,
      onDispose: () => {},
    })
    if (Bound instanceof Error) throw Bound
    return <Bound editor={fixture.editor} instance={instance} active />
  }
  const detachLeft = debug.attach(left, presentation('First scene logs'))
  const detachRight = debug.attach(right, presentation('Second scene logs'))
  const unbound = tab()
  const mounted = render(
    <>
      <section aria-label="First tab">{bind(left)}</section>
      <section aria-label="Second tab">{bind(right)}</section>
      <section aria-label="Unbound tab">{bind(unbound)}</section>
    </>
  )
  try {
    expect(
      within(screen.getByRole('region', { name: 'First tab' })).getByText(
        'First scene logs'
      )
    ).toBeVisible()
    expect(
      within(screen.getByRole('region', { name: 'Second tab' })).getByText(
        'Second scene logs'
      )
    ).toBeVisible()
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Unbound tab' })).getByRole(
        'button',
        { name: 'Open Modeling' }
      )
    )
    expect(openModeling).toHaveBeenCalledWith(unbound)
  } finally {
    mounted.unmount()
    detachLeft()
    detachRight()
    fixture.dispose()
  }
})
