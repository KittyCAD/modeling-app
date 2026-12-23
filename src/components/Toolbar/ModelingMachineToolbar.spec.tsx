import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createActor, type ActorRefFrom } from 'xstate'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: () => {
    throw new Error('Toolbar used the global app')
  },
  useSingletons: () => {
    throw new Error('Toolbar used global singletons')
  },
}))
import {
  ModelingMachineToolbar,
  type ModelingMachineToolbarHost,
} from '@src/components/Toolbar/ModelingMachineToolbar'
import { modelingMachine } from '@src/machines/modelingMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { buildToolbarConfig } from '@src/lib/toolbar'
import { createEmptyAst } from '@src/editor/plugins/ast'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import type { mirrorConstraintTool } from '@src/machines/sketchSolve/tools/constraintToolMachine'
import {
  createLineApiObject,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'

async function fixture() {
  const input = await buildModelingMachineInput()
  const machine = modelingMachine.provide({
    guards: {
      'Selection is sketchBlock': () => false,
      'Artifact graph is empty': () => false,
    },
    actions: {
      'set modeling idle double-click callback': () => {},
      'restore modeling camera controls': () => {},
      'reset client scene mouse handlers': () => {},
      'hide default planes': () => {},
      'show planes sketch no face': () => {},
      'set selection filter to faces only': () => {},
      'set selection filter to defaults': () => {},
      'stop scene infra': () => {},
    },
  })
  const actor = createActor(machine, { input }).start()
  const send = vi.fn<typeof actor.send>((event) => actor.send(event))
  const toolbarConfig = buildToolbarConfig({ send: vi.fn() })
  toolbarConfig.modeling.items = [
    {
      id: 'start',
      title: 'Start Sketch',
      icon: 'sketch',
      status: 'available',
      links: [],
      onClick: ({ modelingSend }) => modelingSend({ type: 'Enter sketch' }),
    },
  ]
  toolbarConfig.onlyCancel.items = [
    {
      id: 'cancel',
      title: 'Cancel',
      status: 'available',
      links: [],
      onClick: ({ modelingSend }) => modelingSend({ type: 'Cancel' }),
    },
  ]
  const host: ModelingMachineToolbarHost = {
    toolbarConfig,
    registeredCommands: [],
    activeDialogCommandKey: undefined,
    keymapTree: { items: [], root: { children: new Map(), items: [] } },
    keymapScopes: [],
    platform: '',
    wasmInstance: input.wasmInstance,
    ast: createEmptyAst(),
    artifactGraph: new Map(),
    editorHasFocus: false,
    execute: { run: vi.fn(async () => {}), keystrokes: undefined },
    toasts: [],
  }
  function View({
    disabled = false,
    unrendered = false,
    readOnly = false,
    sketchActor,
  }: {
    disabled?: boolean
    unrendered?: boolean
    readOnly?: boolean
    sketchActor?: ActorRefFrom<typeof sketchSolveMachine>
  }) {
    const snapshot = actor.getSnapshot()
    const state = { ...snapshot, children: { ...snapshot.children } }
    if (sketchActor) {
      Object.assign(state.children, { sketchSolveMachine: sketchActor })
    }
    return (
      <ModelingMachineToolbar
        state={state}
        context={snapshot.context}
        send={send}
        actor={actor}
        isExecuting={disabled}
        readOnly={readOnly}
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
  return { actor, host, View, send, input }
}

function mirrorSketch(toolbar: Awaited<ReturnType<typeof fixture>>) {
  const line = createLineApiObject({ id: 10, start: 1, end: 2 })
  const objects: ApiObject[] = [
    {
      ...line,
      id: 0,
      kind: {
        type: 'Sketch',
        args: { on: { default: 'xy' } },
        plane: 0,
        segments: [10, 11, 12],
        constraints: [20],
      },
    },
    ...[1, 2, 3, 4, 5, 6].map((id) => createPointApiObject({ id })),
    line,
    createLineApiObject({ id: 11, start: 3, end: 4 }),
    createLineApiObject({ id: 12, start: 5, end: 6 }),
    {
      ...line,
      id: 20,
      kind: {
        type: 'Constraint',
        constraint: { type: 'Mirror', input: [[10, 11]], axis: 12 },
      },
    },
  ]
  return createActor(
    sketchSolveMachine.provide({
      actions: {
        'send tool equipped to parent': () => {},
        'send tool unequipped to parent': () => {},
        'update selected code highlight': () => {},
        'refresh selection styling': () => {},
      },
    }),
    {
      input: {
        kclManager: toolbar.input.kclManager,
        sketchId: 0,
        initialSceneGraphDelta: createSceneGraphDelta(objects),
      },
    }
  ).start()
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
    expect(first.actor.getSnapshot().matches('Sketch no face')).toBe(true)
    expect(second.actor.getSnapshot().matches('idle')).toBe(true)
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
    expect(first.actor.getSnapshot().matches('idle')).toBe(true)
    act(() =>
      second.actor.send({
        type: 'show non-visual constraints changed',
        data: { value: true },
      })
    )
    expect(first.actor.getSnapshot().context.showNonVisualConstraints).toBe(
      false
    )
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

it('updates Mirror prompts from the supplied tool actor without changing a sibling view', async () => {
  const first = await fixture(),
    second = await fixture()
  const firstSketch = mirrorSketch(first),
    secondSketch = mirrorSketch(second)
  try {
    for (const sketch of [firstSketch, secondSketch]) {
      sketch.send({ type: 'update selected ids', data: { selectedIds: [10] } })
      sketch.send({
        type: 'equip tool',
        data: { tool: 'mirrorConstraintTool' },
      })
    }
    render(
      <>
        <section aria-label="First">
          <first.View sketchActor={firstSketch} />
        </section>
        <section aria-label="Second">
          <second.View sketchActor={secondSketch} />
        </section>
      </>
    )
    const a = within(screen.getByRole('region', { name: 'First' })),
      b = within(screen.getByRole('region', { name: 'Second' }))
    expect(a.getByRole('status')).toHaveTextContent('Select a mirror axis.')
    expect(b.getByRole('status')).toHaveTextContent('Select a mirror axis.')
    const tool = firstSketch.getSnapshot().context.childTool as
      | ActorRefFrom<typeof mirrorConstraintTool>
      | undefined
    if (!tool) {
      throw new Error('Expected the Mirror tool to be equipped')
    }
    act(() => tool.send({ type: 'set shift held', held: true }))
    expect(a.getByRole('status')).toHaveTextContent(
      'Select elements to mirror.'
    )
    expect(b.getByRole('status')).toHaveTextContent('Select a mirror axis.')
    act(() => tool.send({ type: 'set shift held', held: false }))
    expect(a.getByRole('status')).toHaveTextContent('Select a mirror axis.')
  } finally {
    firstSketch.stop()
    secondSketch.stop()
    first.actor.stop()
    second.actor.stop()
  }
})

it('routes Break mirror to its supplied view and respects read-only or busy state', async () => {
  const first = await fixture(),
    second = await fixture()
  const firstSketch = mirrorSketch(first),
    secondSketch = mirrorSketch(second)
  try {
    for (const sketch of [firstSketch, secondSketch]) {
      sketch.send({ type: 'update selected ids', data: { selectedIds: [20] } })
    }
    const view = render(<first.View sketchActor={firstSketch} readOnly />)
    expect(screen.getByRole('button', { name: 'Break mirror' })).toBeDisabled()
    view.rerender(<first.View sketchActor={firstSketch} disabled />)
    expect(screen.getByRole('button', { name: 'Break mirror' })).toBeDisabled()
    view.rerender(<first.View sketchActor={firstSketch} unrendered />)
    expect(screen.getByRole('button', { name: 'Break mirror' })).toBeDisabled()
    view.rerender(
      <>
        <section aria-label="First">
          <first.View sketchActor={firstSketch} />
        </section>
        <section aria-label="Second">
          <second.View sketchActor={secondSketch} />
        </section>
      </>
    )
    fireEvent.click(
      within(screen.getByRole('region', { name: 'First' })).getByRole(
        'button',
        { name: 'Break mirror' }
      )
    )
    expect(first.send).toHaveBeenCalledExactlyOnceWith({
      type: 'delete selected',
    })
    expect(second.send).not.toHaveBeenCalled()
  } finally {
    firstSketch.stop()
    secondSketch.stop()
    first.actor.stop()
    second.actor.stop()
  }
})
