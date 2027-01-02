import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { VectorInput } from '@src/lib/modelingDialog/VectorInput'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

const emptySelection = { graphSelections: [], otherSelections: [] }

it('keeps vector coordinate expressions editable and rejects partial vectors', async () => {
  const world = await buildTheWorldAndNoEngineConnection()
  onTestFinished(() => {
    world.kclManager.close()
    world.rustContext.destroy()
    world.settingsActor.stop()
    world.commandBarActor.stop()
  })
  const validation = vi.fn()
  const settings = createTestSettings()
  function Harness() {
    const [value, setValue] = useState('[1mm + 2mm, 4mm, 5mm]')
    return (
      <VectorInput
        arg={{
          inputType: 'kcl',
          allowArrays: true,
          required: false,
          createVariable: 'disallow',
        }}
        label="Translation"
        name="xyz"
        dimensions={3}
        isRequired={false}
        kclManager={world.kclManager}
        wasmPromise={world.kclManager.wasmInstancePromise}
        settings={settings}
        selectionRanges={emptySelection}
        value={value}
        onChange={(change) => {
          if (change.source === 'edit' && typeof change.value === 'string')
            setValue(change.value)
        }}
        onValidationChange={validation}
      />
    )
  }
  await act(async () => render(<Harness />))
  expect(screen.getByRole('textbox', { name: 'Translation X' })).toHaveValue(
    '1mm + 2mm'
  )
  await waitFor(() =>
    expect(validation).toHaveBeenLastCalledWith({
      canSubmit: true,
      isChecking: false,
    })
  )
  const y = screen.getByRole('textbox', { name: 'Translation Y' })
  fireEvent.change(y, { target: { value: '' } })
  expect(validation).toHaveBeenLastCalledWith({
    canSubmit: false,
    isChecking: false,
  })
  fireEvent.change(y, { target: { value: '6mm, 7mm' } })
  expect(
    await screen.findByText('Enter one value per coordinate.')
  ).toBeVisible()
  expect(validation).toHaveBeenLastCalledWith({
    canSubmit: false,
    isChecking: false,
  })
  fireEvent.change(y, { target: { value: '6mm' } })
  await waitFor(() =>
    expect(validation).toHaveBeenLastCalledWith({
      canSubmit: true,
      isChecking: false,
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Use KCL expression' }))
  const expression = screen.getByRole('textbox', { name: 'Translation' })
  expect(expression).toHaveTextContent('[1mm + 2mm, 6mm, 5mm]')
  expect(
    screen.getByRole('button', { name: 'Use coordinate inputs' })
  ).toBeVisible()

  await waitFor(() =>
    expect(validation).toHaveBeenLastCalledWith(
      expect.objectContaining({ canSubmit: true, isChecking: false })
    )
  )
  const editor = EditorView.findFromDOM(expression)
  await act(async () => {
    editor?.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: '[1mm, 2mm, 3mm, 4mm]',
      },
    })
  })
  expect(expression).toHaveTextContent('[1mm, 2mm, 3mm, 4mm]')
  await waitFor(() =>
    expect(validation).toHaveBeenLastCalledWith(
      expect.objectContaining({ canSubmit: false, isChecking: false })
    )
  )
  expect(
    screen.queryByRole('button', { name: 'Use coordinate inputs' })
  ).not.toBeInTheDocument()
})
