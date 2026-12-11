import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import path from 'node:path'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: () => {
    throw new Error('Toolbar used the global app')
  },
  useSingletons: () => {
    throw new Error('Toolbar used global singletons')
  },
}))
vi.mock('@src/lib/cam/toolpathWorker.ts?worker', async () => {
  const { parseCamToolpath } = await import('@src/lib/cam/parseToolpath')
  return {
    default: class CamToolpathWorker {
      onmessage?: (event: { data: CamToolpathResult }) => void
      postMessage({ bytes, program }: CamToolpathRequest) {
        const positions = parseCamToolpath(
          new TextDecoder().decode(bytes),
          program
        )
        this.onmessage?.({
          data:
            positions instanceof Error
              ? { error: positions.message }
              : { positions },
        })
      }
      terminate() {}
    },
  }
})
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
import type ModelingAppFile from '@src/lib/modelingAppFile'
import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { CamToolpathRequest, CamToolpathResult } from '@src/lib/cam/types'

async function fixture() {
  const input = await buildModelingMachineInput()
  const machine = modelingMachine.provide({
    guards: {
      'Selection is sketchBlock': () => false,
      'Selection is on face': () => false,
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
  }: {
    disabled?: boolean
    unrendered?: boolean
  }) {
    const snapshot = actor.getSnapshot()
    return (
      <ModelingMachineToolbar
        state={snapshot}
        context={snapshot.context}
        send={(event) => actor.send(event)}
        actor={actor}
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

it('lists the generated programs and previews only the selected program', async () => {
  const toolbar = await fixture()
  const model = toolbar.actor.getSnapshot().context.kclManager
  const stepExport = Promise.withResolvers<ModelingAppFile[]>()
  const directory = '/cam/output/run-test/gcode'
  const program = { name: '07-front-openings.nc', rotateX: -90, rotateY: 0 }
  const reportPath = path.join(directory, 'machining-time.txt')
  const saved = { directory, programs: [program], reportPaths: [reportPath] }
  let savedRuns: (typeof saved)[] = []
  const listLocalCamRuns = vi.fn(async () => savedRuns)
  const runLocalCam = vi.fn(async () => {
    savedRuns = [saved]
    return saved
  })
  const readFileBounded = vi.fn(async (file: string) =>
    new TextEncoder().encode(
      file === reportPath ? 'Total 0.495 h' : 'G0 X1 Y2 Z3\nG1 Z4'
    )
  )
  vi.stubGlobal('electron', {
    runLocalCam,
    listLocalCamRuns,
    readFileBounded,
    path,
  })
  try {
    const ast = await model.safeParse('value = 1')
    if (!ast) throw new Error('Failed to parse test model')
    model.ast = ast
    model.hasEditsSinceLastExecutionSignal.value = false
    model.sceneInfra.localRenderer = {} as LocalRenderer
    const exportStep = vi
      .spyOn(model.rustContext, 'export')
      .mockReturnValue(stepExport.promise)
    render(<toolbar.View />)
    const camButton = screen.getByRole('button', { name: 'Export to CAM' })

    fireEvent.click(camButton)
    expect(exportStep).toHaveBeenCalledOnce()
    expect(exportStep.mock.calls[0][0]).toMatchObject({
      type: 'step',
      units: 'mm',
    })
    expect(camButton).toBeDisabled()
    expect(runLocalCam).not.toHaveBeenCalled()

    const contents = new Uint8Array([1, 2, 3])
    await act(async () => stepExport.resolve([{ name: 'part.step', contents }]))
    expect(runLocalCam).toHaveBeenCalledExactlyOnceWith(contents)
    await waitFor(() => expect(camButton).toBeEnabled())

    const programs = await screen.findByRole('combobox', {
      name: 'CAM programs',
    })
    expect(
      screen.getByRole('option', { name: program.name })
    ).toBeInTheDocument()
    expect(readFileBounded).not.toHaveBeenCalled()
    fireEvent.change(programs, {
      target: { value: path.join(directory, program.name) },
    })
    await waitFor(() =>
      expect(model.sceneInfra.camToolpath.value?.positions).toEqual(
        new Float32Array([1, -3, 2, 1, -4, 2])
      )
    )
    expect(readFileBounded).toHaveBeenCalledExactlyOnceWith(
      `${directory}/${program.name}`,
      expect.any(Number)
    )
    fireEvent.click(screen.getByRole('button', { name: 'View CAM report' }))
    expect(await screen.findByText('Total 0.495 h')).toBeInTheDocument()
    expect(readFileBounded).toHaveBeenLastCalledWith(
      reportPath,
      expect.any(Number)
    )
    fireEvent.change(programs, { target: { value: '' } })
    expect(screen.queryByText('Total 0.495 h')).not.toBeInTheDocument()
    expect(model.sceneInfra.camToolpath.value).toBeNull()
  } finally {
    vi.unstubAllGlobals()
    toolbar.actor.stop()
  }
})

it('offers saved CAM programs for the active model without starting an export', async () => {
  const toolbar = await fixture()
  const model = toolbar.actor.getSnapshot().context.kclManager
  const directory = '/cam/output/run-saved/gcode'
  const file = path.join(directory, '09-bottom-release.nc')
  const program = { name: '09-bottom-release.nc', rotateX: 180, rotateY: 0 }
  const sourcePath = '/projects/pocket-pocket/main.kcl'
  const otherSourcePath = '/projects/other/main.kcl'
  const listLocalCamRuns = vi.fn(async () => [
    { directory, programs: [program], sourcePath },
    {
      directory: '/cam/output/run-other/gcode',
      programs: [program],
      sourcePath: otherSourcePath,
    },
  ])
  const readFileBounded = vi.fn(async () =>
    new TextEncoder().encode('G0 X1 Y2 Z3\nG1 Z4')
  )
  const runLocalCam = vi.fn()
  vi.stubGlobal('electron', {
    path,
    listLocalCamRuns,
    readFileBounded,
    runLocalCam,
  })
  try {
    model.path = sourcePath
    model.sceneInfra.localRenderer = {} as LocalRenderer
    const exportStep = vi.spyOn(model.rustContext, 'export')
    render(<toolbar.View />)
    const programs = await screen.findByRole('combobox', {
      name: 'CAM programs',
    })
    expect(screen.getByRole('group', { name: 'run-saved' })).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'run-other' })
    ).not.toBeInTheDocument()
    fireEvent.change(programs, { target: { value: file } })
    await waitFor(() =>
      expect(model.sceneInfra.camToolpath.peek()?.positions).toEqual(
        new Float32Array([1, -2, -3, 1, -2, -4])
      )
    )
    expect(listLocalCamRuns).toHaveBeenCalledOnce()
    expect(readFileBounded).toHaveBeenCalledExactlyOnceWith(
      file,
      expect.any(Number)
    )
    expect(runLocalCam).not.toHaveBeenCalled()
    expect(exportStep).not.toHaveBeenCalled()
    act(() => {
      model.engineSceneGenerationSignal.value = 123
    })
    expect(model.sceneInfra.camToolpath.peek()).toBeNull()
    act(() => {
      model.path = otherSourcePath
    })
    expect(screen.getByRole('group', { name: 'run-other' })).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'run-saved' })
    ).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
    toolbar.actor.stop()
  }
})
