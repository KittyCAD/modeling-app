import { useSignals } from '@preact/signals-react/runtime'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useMemo } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { CodePreviewPanel } from '@src/lib/editors/CodePreviewPanel'
import { codePreviewFor } from '@src/lib/editors/codePreview'
import type { Command } from '@src/lib/commandTypes'
import { useCodePreview } from '@src/lib/modelingDialog/useCodePreview'
import { Themes } from '@src/lib/theme'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

it('previews the current codemod draft without editing the live document', async () => {
  const { kclManager, rustContext, commandBarActor, settingsActor } =
    await buildTheWorldAndNoEngineConnection()
  onTestFinished(() => {
    kclManager.close()
    rustContext.destroy()
    commandBarActor.stop()
    settingsActor.stop()
  })
  const onSubmit = vi.fn()
  const command = {
    name: 'Offset plane',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    onSubmit,
    args: {
      plane: {
        inputType: 'selection',
        required: true,
        selectionTypes: ['plane'],
        multiple: false,
      },
      offset: { inputType: 'kcl', required: true },
    },
  } satisfies Command
  commandBarActor.send({ type: 'Open' })
  commandBarActor.send({ type: 'Select command', data: { command } })
  expect(commandBarActor.getSnapshot().context.selectedCommand?.name).toBe(
    command.name
  )
  const liveView = kclManager.editorView
  const original = liveView.state.doc.toString()
  const preview = codePreviewFor(liveView)
  function Harness({ offset }: { offset: string }) {
    useSignals()
    const draft = useMemo(
      () => ({
        plane: {
          graphSelections: [],
          otherSelections: [{ name: 'XY', id: 'plane-xy' }],
        },
        offset,
      }),
      [offset]
    )
    const { toggle } = useCodePreview({
      context: commandBarActor.getSnapshot().context,
      draft,
      incomplete: false,
      model: kclManager,
      commands: commandBarActor,
      theme: Themes.Light,
      openEditor: () => liveView,
    })
    const snapshot = preview.value
    return (
      <>
        <button type="button" onClick={toggle}>
          Preview code
        </button>
        {snapshot && (
          <CodePreviewPanel
            preview={snapshot}
            onClose={() => {
              preview.value = undefined
            }}
          />
        )}
      </>
    )
  }
  const { rerender } = render(<Harness offset="7mm" />)
  fireEvent.click(screen.getByRole('button', { name: 'Preview code' }))
  expect(await screen.findByTestId('code-changes-diff')).toHaveTextContent(
    'offset = 7mm'
  )
  rerender(<Harness offset="12mm" />)
  await waitFor(() =>
    expect(screen.getByTestId('code-changes-diff')).toHaveTextContent(
      'offset = 12mm'
    )
  )
  fireEvent.click(screen.getByRole('button', { name: 'Back to code' }))
  expect(screen.queryByTestId('code-changes-diff')).not.toBeInTheDocument()
  expect(liveView.state.doc.toString()).toBe(original)
  expect(onSubmit).not.toHaveBeenCalled()
})
