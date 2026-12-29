import { toolbarInputs, toolbarActions } from '@src/lib/kcl/machine/toolbar'
import type { ModelingServices } from '@src/lib/kcl/modeling/sessionController'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: () => {
    throw new Error('Toolbar used the global app')
  },
}))
import {
  ModelingMachineToolbar,
  type ModelingMachineToolbarHost,
} from '@src/components/Toolbar/ModelingMachineToolbar'
import {
  headlessSceneControls,
  buildModelingMachineInput,
} from '@src/unitTestUtils'
import { buildToolbarConfig } from '@src/lib/toolbar'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'

async function fixture() {
  const input = await buildModelingMachineInput()
  const machine: Partial<ModelingServices> = {
    controls: headlessSceneControls,
  }
  const actor = createModelingSession(input, machine).start()
  const toolbarConfig = buildToolbarConfig({ send: vi.fn() })
  toolbarConfig.modeling.items = [
    {
      id: 'start',
      title: 'Start Sketch',
      icon: 'sketch',
      status: 'available',
      links: [],
      onClick: ({ actions }) => actions.enterSketch(),
    },
  ]
  toolbarConfig.onlyCancel.items = [
    {
      id: 'cancel',
      title: 'Cancel',
      status: 'available',
      links: [],
      onClick: ({ actions }) => actions.cancel(),
    },
  ]
  const host: ModelingMachineToolbarHost = {
    toolbarConfig,
    registeredCommands: [],
    activeDialogCommandKey: undefined,
    keymapTree: { items: [], root: { children: new Map(), items: [] } },
    keymapScopes: [],
    platform: '',
    execute: { run: vi.fn(async () => {}), keystrokes: undefined },
    toasts: [],
  }
  function View({
    disabled = false,
    unrendered = false,
  }: {
    disabled?: boolean
    unrendered?: boolean
  }) {
    return (
      <ModelingMachineToolbar
        {...toolbarInputs(
          actor,
          input.results,
          input.wasmInstance,
          toolbarActions(actor.send, vi.fn()),
          false
        )}
        isExecuting={disabled}
        disableModelingForUnrenderedChanges={unrendered}
        overallState={NetworkHealthState.Ok}
        immediateState={{
          type: EngineConnectionStateType.ConnectionEstablished,
        }}
        isStreamReady
        isStreamAcceptingInput
        host={host}
      />
    )
  }
  return { actor, host, View }
}

it('uses the supplied machine for awaiting-target and cancel toolbars without touching a sibling or global context', async () => {
  const first = await fixture(),
    second = await fixture()
  try {
    const view = render(
      <>
        <section aria-label="First">
          <first.View />
        </section>
        <section aria-label="Second">
          <second.View />
        </section>
      </>
    )
    const a = within(screen.getByRole('region', { name: 'First' })),
      b = within(screen.getByRole('region', { name: 'Second' }))
    fireEvent.click(a.getByRole('button', { name: 'Start Sketch' }))
    expect(first.actor.pickingPlane.peek()).toBe(true)
    expect(second.actor.idle.peek()).toBe(true)
    view.rerender(
      <>
        <section aria-label="First">
          <first.View />
        </section>
        <section aria-label="Second">
          <second.View />
        </section>
      </>
    )
    expect(
      a.getByText('Select a plane or face to start sketching.')
    ).toBeInTheDocument()
    expect(b.getByRole('button', { name: 'Start Sketch' })).toBeEnabled()
    fireEvent.click(a.getByRole('button', { name: 'Cancel' }))
    expect(first.actor.idle.peek()).toBe(true)
  } finally {
    first.actor.stop()
    second.actor.stop()
  }
})

it('uses supplied execution readiness and command configuration when rerendered', async () => {
  const f = await fixture()
  try {
    const view = render(<f.View disabled />)
    expect(screen.getByRole('button', { name: 'Start Sketch' })).toBeDisabled()
    view.rerender(<f.View />)
    expect(screen.getByRole('button', { name: 'Start Sketch' })).toBeEnabled()
    f.host.toolbarConfig = {
      ...f.host.toolbarConfig,
      modeling: { ...f.host.toolbarConfig.modeling, items: [] },
    }
    view.rerender(<f.View />)
    expect(
      screen.queryByRole('button', { name: 'Start Sketch' })
    ).not.toBeInTheDocument()
  } finally {
    f.actor.stop()
  }
})

it('uses the supplied Execute action and shortcut instead of looking up the legacy command', async () => {
  const toolbar = await fixture()
  const execute = vi.fn(async () => {})
  toolbar.host.execute = { run: execute, keystrokes: ['mod+enter'] }
  try {
    const view = render(<toolbar.View unrendered />)
    const button = screen.getByRole('button', { name: /Execute Ctrl\+enter$/ })
    fireEvent.click(button)
    expect(execute).toHaveBeenCalledOnce()
    toolbar.host.execute = { run: execute, keystrokes: undefined }
    view.rerender(<toolbar.View unrendered />)
    expect(button).toHaveAccessibleName(/Execute$/)
    expect(button.querySelector('kbd')).toBeNull()
  } finally {
    toolbar.actor.stop()
  }
})
