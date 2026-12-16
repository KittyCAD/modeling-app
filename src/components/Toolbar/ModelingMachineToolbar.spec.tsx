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
import type {
  CamRun,
  CamToolpathRequest,
  CamToolpathResult,
} from '@src/lib/cam/types'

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
      file === reportPath
        ? 'FreeCAD estimate\nTotal 0.495 h'
        : 'G0 X1 Y2 Z3\nG1 Z4'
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
    expect(runLocalCam).toHaveBeenCalledExactlyOnceWith(
      contents,
      model.path,
      model.systemDeps.projectPath.value
    )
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
    expect(
      await screen.findByText('CAM engine estimate Total 0.495 h')
    ).toBeInTheDocument()
    expect(screen.queryByText(/FreeCAD estimate/)).not.toBeInTheDocument()
    expect(readFileBounded).toHaveBeenLastCalledWith(
      reportPath,
      expect.any(Number)
    )
    fireEvent.change(programs, { target: { value: '' } })
    expect(screen.queryByText(/Total 0.495 h/)).not.toBeInTheDocument()
    expect(model.sceneInfra.camToolpath.value).toBeNull()
  } finally {
    vi.unstubAllGlobals()
    toolbar.actor.stop()
  }
})

it('lists programs for the active project and previews only the current model', async () => {
  const toolbar = await fixture()
  const model = toolbar.actor.getSnapshot().context.kclManager
  const directory = '/cam/output/run-saved/gcode'
  const file = path.join(directory, '09-bottom-release.nc')
  const program = { name: '09-bottom-release.nc', rotateX: 180, rotateY: 0 }
  const sourcePath = '/projects/pocket-pocket/main.kcl'
  const siblingPath = '/projects/pocket-pocket/plate.kcl'
  const otherSourcePath = '/projects/other/main.kcl'
  const projectPath = path.dirname(sourcePath)
  const otherProject = path.dirname(otherSourcePath)
  const siblingDirectory = '/cam/output/run-plate/gcode'
  const pendingOther = Promise.withResolvers<CamRun[]>()
  const listLocalCamRuns = vi.fn(
    async (project: string): Promise<CamRun[]> =>
      project === projectPath
        ? [
            { directory, programs: [program], sourcePath },
            {
              directory: siblingDirectory,
              programs: [program],
              sourcePath: siblingPath,
            },
          ]
        : pendingOther.promise
  )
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
    model.systemDeps.projectPath.value = projectPath
    model.sceneInfra.localRenderer = {} as LocalRenderer
    const exportStep = vi.spyOn(model.rustContext, 'export')
    render(<toolbar.View />)
    const programs = await screen.findByRole('combobox', {
      name: 'CAM programs',
    })
    expect(screen.getByRole('group', { name: 'run-saved' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'run-plate' })).toBeInTheDocument()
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
    expect(listLocalCamRuns).toHaveBeenCalledWith(projectPath)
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
    fireEvent.change(screen.getByRole('combobox', { name: 'CAM programs' }), {
      target: { value: path.join(siblingDirectory, program.name) },
    })
    expect(
      screen.getByText('Open plate.kcl to preview this program.')
    ).toBeVisible()
    expect(readFileBounded).toHaveBeenCalledOnce()
    act(() => {
      model.path = otherSourcePath
      model.systemDeps.projectPath.value = otherProject
    })
    expect(
      screen.queryByRole('group', { name: 'run-saved' })
    ).not.toBeInTheDocument()
    await act(async () =>
      pendingOther.resolve([
        {
          directory: '/cam/output/run-other/gcode',
          programs: [program],
          sourcePath: otherSourcePath,
        },
      ])
    )
    expect(screen.getByRole('group', { name: 'run-other' })).toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
    toolbar.actor.stop()
  }
})

it('opens a CAM program requested by Zookeeper and links the reviewed Rhino face', async () => {
  const toolbar = await fixture()
  const model = toolbar.actor.getSnapshot().context.kclManager
  const directory = '/cam/output/run-full/gcode'
  const name = '02-top-rough.nc'
  const finish = '03-top-finish-04.nc'
  const faceId = '0ebe06c7-e5ce-5329-8a12-5f233913662d'
  const secondFaceId = '5dafa22d-7710-59be-af57-c2c7540e6558'
  const linkCamFaces = vi.fn(async () => ({
    [name]: [{ stepFace: 179, faceId, role: 'depth-target' }],
    [finish]: [
      { stepFace: 37, faceId: secondFaceId, role: 'pocket-overlap', cutZ: 5.5 },
      { stepFace: 179, faceId, role: 'pocket-overlap', cutZ: 3.175 },
    ],
  }))
  vi.stubGlobal('electron', {
    path,
    runLocalCam: vi.fn(),
    linkCamFaces,
    listLocalCamRuns: vi.fn(async () => [
      {
        directory,
        sourcePath: model.path,
        hasFaceTargets: true,
        programs: [name, finish].map((name) => ({
          name,
          rotateX: 0,
          rotateY: 0,
        })),
      },
    ]),
  })
  try {
    model.hasEditsSinceLastExecutionSignal.value = false
    render(<toolbar.View />)
    const programs = await screen.findByRole('combobox', {
      name: 'CAM programs',
    })
    act(() => {
      model.camProgramRequest.value = {
        file: path.join(directory, name),
        sceneGeneration: model.engineSceneGenerationSignal.value,
      }
    })
    expect(programs).toHaveValue(path.join(directory, name))
    expect(
      screen.getByText(
        'Review a body in DfM to link this program to its features.'
      )
    ).toBeInTheDocument()
    expect(model.camDfmSelection.value?.program.file).toBe(
      path.join(directory, name)
    )
    expect(linkCamFaces).not.toHaveBeenCalled()

    act(() => {
      model.camDfmReview.value = {
        archive: 'AQID',
        isCurrent: () => true,
        features: [
          {
            id: 'pocket:12',
            title: 'Pocket',
            category: 'Pocket',
            targetFaceIds: [faceId],
          },
          {
            id: 'pocket:37',
            title: 'Pocket',
            category: 'Pocket',
            targetFaceIds: [secondFaceId],
          },
        ],
      }
    })
    expect(
      await screen.findByText('Depth target · pocket:12')
    ).toBeInTheDocument()
    expect(linkCamFaces).toHaveBeenCalledExactlyOnceWith(directory, 'AQID', [
      faceId,
      secondFaceId,
    ])
    expect(model.camDfmSelection.value?.target?.faceIds).toEqual([faceId])
    fireEvent.change(programs, {
      target: { value: path.join(directory, finish) },
    })
    expect(await screen.findByText('DfM feature links (2)')).toBeInTheDocument()
    expect(model.camDfmSelection.value?.target?.faceIds).toEqual([
      secondFaceId,
      faceId,
    ])
    act(() => {
      model.hasEditsSinceLastExecutionSignal.value = true
    })
    expect(screen.queryByText('DfM feature links (2)')).not.toBeInTheDocument()
    expect(model.camDfmSelection.value?.target).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
    toolbar.actor.stop()
  }
})
