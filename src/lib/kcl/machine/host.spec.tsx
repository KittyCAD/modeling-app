import { runCommand } from '@src/lib/commands/operation'
import { getAllOperations, type Artifact } from '@src/lang/wasm'
import { isFunctionCallOperation } from '@src/lib/operations'
import { prepareToEditFunctionCall } from '@src/lib/operations'
import { getKclCommandValue } from '@src/lib/testHelpers'
import { createCodeSurface } from '@src/lib/editors/codeSurface'
import { undoDepth } from '@codemirror/commands'
import { StateEffect } from '@codemirror/state'
import { correspondenceCodeExtension } from '@src/lib/kcl/correspondence/codeExtension'
import { gatherKclProjectSource } from '@src/lib/kclProjectSource'
import { createProjectForTest } from '@src/unitTestUtils'
import { ModelingFeatureTree } from '@src/lib/kcl/featureTree/ModelingFeatureTree'
import { EditorView } from '@codemirror/view'
import {
  closeCompletion,
  currentCompletions,
  startCompletion,
} from '@codemirror/autocomplete'
import { observeFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import { createModelingSourceNavigation } from '@src/lib/kcl/modeling/revealSource'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import { testCorrespondenceBridge } from '@src/lib/kcl/correspondence/testBridge'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { createMachineProjectMetadata } from '@src/lib/kcl/machine/projectMetadata'
import { MachineModelingView } from '@src/lib/kcl/machine/View'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { Suspense } from 'react'
import toast from 'react-hot-toast'

import type { WebSocketResponse } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  RAYCASTABLE_PLANE,
  SKETCH_SOLVE_GROUP,
} from '@src/clientSideScene/sceneUtils'
import { KclManagerEvents } from '@src/lang/KclManager'
import { useApp, useSingletons } from '@src/lib/boot'
import {
  machineBehavior,
  machinePresentation,
} from '@src/lib/kcl/machine/behavior'
import {
  createMachineModelingHost,
  type MachineModelingOwner,
  openMachineModelingOwner,
} from '@src/lib/kcl/machine/host'
import { executionDiagnostics } from '@src/lib/kcl/execution/diagnostics'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { Themes } from '@src/lib/theme'
import { SKETCH_SOLVE_ORIGIN_SPRITE } from '@src/machines/sketchSolve/originSprite'
import {
  KEYMAP_SCHEMA_VERSION,
  findKeymapItemForCommand,
} from '@src/registry/contracts/keymap'
import {
  act,
  cleanup as cleanupReact,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Sprite, Vector2, Vector3 } from 'three'
import { assert, expect, it, vi } from 'vitest'
vi.mock('@src/lib/browserSaveFile', () => ({
  browserSaveFile: vi.fn(async () => {}),
}))
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({ version: 2, bindings: [] }),
  writeUserKeymapFile: async () => {},
}))

it.each(['local', 'streamed'] as const)(
  'shows the default planes in an empty %s scene until the user hides one',
  async (presentation) => {
    const view = await openMachineTestView(
      presentation,
      '@settings(kclVersion = 3.0)\n'
    )
    try {
      const { owner } = view
      const visibility = () =>
        owner.modelingSnapshot.peek().context.defaultPlaneVisibility
      expect(visibility()).toEqual({ xy: true, xz: true, yz: true })
      const planeId = owner.rust.defaultPlanes?.xy
      assert(planeId)
      owner.actor.send({
        type: 'Toggle default plane visibility',
        planeKey: 'xy',
        planeId,
      })
      expect(visibility()).toEqual({ xy: false, xz: true, yz: true })
    } finally {
      await view.dispose()
    }
  }
)

it.each(['standalone', 'project'])(
  'reveals source and applies Feature Tree fixes in the owning %s editor',
  async (host) => {
    const projects = createProjectSessionService({
      readFile: vi.fn(async () => new Uint8Array()),
      writeFile: vi.fn(async () => {}),
    })
    const opening =
      host === 'project'
        ? projects.openProject({
            contents: { name: 'example', path: '/', children: [] },
            metadata: { title: 'Example', readWriteAccess: true },
          })
        : undefined
    const kcl = (text: string) => '@settings(kclVersion = 3.0)\n' + text
    const opened = await openMachineTestView('streamed', kcl('lastGood = 42'))
    const { view, owner, native, behavior, deps } = opened
    const execution = observeFeatureTreeExecution({
      editor: view.editor,
      scene: view.context.session.resource,
      execution: view.areaState,
    })
    const codeView = signal<EditorView | undefined>(undefined)
    const codeTab: EditorAreaGroup = {
      id: Symbol(),
      editor: view.editor,
      element: signal(undefined),
      codeView: opening ? signal(undefined) : codeView,
    }
    // A project can reveal Code in a second placement of the same document.
    const visibleCode: EditorAreaGroup = opening
      ? { ...codeTab, id: Symbol(), element: signal(undefined), codeView }
      : codeTab
    const areaTarget: EditorsService['areaTarget'] = (ownerId, areaId) =>
      ownerId === codeTab.id && areaId === 'editors.code'
        ? visibleCode
        : undefined
    const tabs = signal<readonly EditorAreaGroup[]>(opening ? [codeTab] : [])
    const bindArea = vi.fn()
    const revealArea = vi.fn()
    const editors = {
      openingFor: (editor: typeof view.editor) =>
        editor === view.editor ? opening : undefined,
      areaGroups: tabs,
      currentProjectAreaGroups: tabs,
      areaTarget,
      areaGroupsForProject: () => tabs.value,
      bindArea,
      areaState: () =>
        signal({ selected: { id: opening ? 'kcl.modeling' : 'editors.code' } }),
      createAreaGroup: () => {
        tabs.value = [codeTab]
        return codeTab
      },
      revealArea,
    } as unknown as EditorsService
    const revealSource = createModelingSourceNavigation({
      editor: view.editor,
      editors,
      projects,
      files: deps.fileOperations,
      onDispose: () => {},
    })
    await act(async () =>
      render(
        <ModelingFeatureTree
          owner={owner}
          context={behavior}
          execution={execution.state}
          revealSource={revealSource}
          fileOperations={deps.fileOperations}
          openModeling={() => {}}
        />
      )
    )
    const failedRun = async (text: string) => {
      const sources = {
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(text)]]),
      }
      await act(async () => {
        view.editor.dispatch({
          changes: { from: 0, to: view.editor.state.doc.length, insert: text },
        })
        const error = await native
          .execute(sources)
          .catch((cause: unknown) => cause)
        assert(error instanceof Error)
        view.areaState.value = {
          running: false,
          stale: true,
          error,
          failedSources: sources,
        }
      })
    }
    try {
      expect(
        await screen.findByRole('button', { name: /lastGood/ })
      ).toBeVisible()
      const invalid = kcl('// π\nanswer = true || false')
      await failedRun(invalid)
      expect(
        screen.getByText(
          'KCL parse errors are blocking the current feature tree.'
        )
      ).toBeVisible()
      expect(screen.getByRole('button', { name: /lastGood/ })).toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: 'View error' }))
      if (opening) {
        expect(bindArea).toHaveBeenCalledWith(codeTab, 'editors.code')
        expect(revealArea).toHaveBeenCalledWith(codeTab.id, 'editors.code')
      } else {
        expect(revealArea).toHaveBeenCalledWith(codeTab.id)
      }
      const code = new EditorView({ doc: invalid, parent: document.body })
      try {
        await act(async () => {
          codeView.value = code
        })
        const selection = code.state.selection.main
        expect(code.state.sliceDoc(selection.from, selection.to)).toBe('||')

        await act(async () => {
          fireEvent.click(
            screen.getByRole('button', { name: 'Replace \`||\` with \`|\`' })
          )
        })
        expect(code.state.doc.toString()).toBe(
          kcl('// π\nanswer = true | false')
        )
      } finally {
        codeView.value = undefined
        code.destroy()
      }

      await failedRun(kcl('partial = 18\nbroken = missingValue'))
      expect(screen.getByRole('button', { name: /partial/ })).toBeVisible()
      expect(screen.queryByText('lastGood')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'View error' })).toBeNull()
      expect(screen.queryByRole('button', { name: /Execute/ })).toBeNull()
      expect(execution.state.value.readOnly).toBe(true)
    } finally {
      projects.closeProject()
      cleanupReact()
      execution.dispose()
      await opened.dispose()
    }
  }
)

it('opens a function call in its owning Modeling view and resets the draft when switching calls', async () => {
  const opened = await openMachineTestView(
    'local',
    `@settings(kclVersion = 3.0)
fn post(height) {
  length = height * 2
  return length
}
pillar = post(height = 10mm)
second = post(height = 40mm)
`
  )
  const { view, owner, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  const openModeling = vi.fn()
  const doc = view.editor.state.doc.toString()
  const code = new EditorView({ doc, parent: document.body })
  Object.assign(behavior.view, { codeView: signal(code) })
  try {
    // Whitespace-only changes can leave the first call's cached range over the second.
    const [first, second] = getAllOperations(
      execution.state.value.operations
    ).filter(isFunctionCallOperation)
    first.sourceRange = second.sourceRange
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={openModeling}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    fireEvent.doubleClick(
      await screen.findByRole('button', {
        name: /pillar Function call/,
      })
    )
    await screen.findByRole('region', { name: 'Edit post' })
    expect(openModeling).toHaveBeenCalledOnce()
    const height = () => screen.getByRole('textbox', { name: /height/i })
    expect(height()).toHaveTextContent('10mm')
    expect(code.state.selection.main.head).toBe(
      doc.indexOf('post(height = 10mm)')
    )
    await act(async () => {
      fireEvent.doubleClick(
        screen.getByRole('button', {
          name: /second Function call/,
        })
      )
    })
    expect(height()).toHaveTextContent('40mm')
    expect(code.state.selection.main.head).toBe(
      doc.indexOf('post(height = 40mm)')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Edit post' })).toBeNull()
    )
    // A cached graph can still have a sketch at the call's current byte range.
    // Removing the call must not use that unrelated sketch as its artifact.
    const firstCall = 'post(height = 10mm)'
    const firstStart = doc.indexOf(firstCall)
    const unrelatedSketch: Extract<Artifact, { type: 'sketchBlock' }> = {
      type: 'sketchBlock',
      id: 'unrelated-sketch',
      sketchId: 1,
      codeRef: {
        range: [firstStart, firstStart + firstCall.length, 0],
        nodePath: { steps: [] },
        pathToNode: [],
      },
    }
    owner.model.artifactGraph.set(unrelatedSketch.id, unrelatedSketch)
    const deleteSketch = vi.spyOn(owner.model.rustContext, 'deleteSketch')
    const shiftPlaneId = owner.rust.defaultPlanes?.xy
    assert(shiftPlaneId)
    await act(async () => {
      owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'defaultPlaneSelection',
          selection: { name: 'XY', id: shiftPlaneId },
        },
      })
    })
    const beforeShiftClick = owner.actor.getSnapshot().context.selectionRanges
    owner.model.setIsShiftDown(true)
    fireEvent.click(
      screen.getByRole('button', { name: /pillar Function call/ })
    )
    expect(owner.actor.getSnapshot().context.selectionRanges).toBe(
      beforeShiftClick
    )
    owner.model.setIsShiftDown(false)
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /pillar Function call/ })
      )
    })
    expect(owner.actor.getSnapshot().context.selectionRanges).toEqual({
      graphSelections: [],
      otherSelections: [],
    })
    expect(code.state.selection.main.head).toBe(firstStart)
    expect(
      screen
        .getByRole('button', { name: /pillar Function call/ })
        .closest('[data-testid="feature-tree-operation-item"]')?.className
    ).toContain('bg-primary/25')
    fireEvent.contextMenu(
      screen.getByRole('button', { name: /pillar Function call/ })
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'View KCL source code' })
    )
    expect(owner.actor.getSnapshot().context.selectionRanges).toEqual({
      graphSelections: [],
      otherSelections: [],
    })
    await act(async () => {
      owner.actor.send({ type: 'Delete selection' })
    })
    expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
    expect(deleteSketch).not.toHaveBeenCalled()
    expect(view.editor.state.doc.toString()).toBe(doc)
    const planeId = owner.rust.defaultPlanes?.xy
    assert(planeId)
    await act(async () => {
      owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'defaultPlaneSelection',
          selection: { name: 'XY', id: planeId },
        },
      })
    })
    await act(async () => {
      owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: { graphSelections: [], otherSelections: [] },
        },
      })
    })
    expect(
      screen
        .getByRole('button', { name: /pillar Function call/ })
        .closest('[data-testid="feature-tree-operation-item"]')?.className
    ).not.toContain('bg-primary/25')
    fireEvent.click(
      screen.getByRole('button', { name: /pillar Function call/ })
    )
    expect(
      screen
        .getByRole('button', { name: /pillar Function call/ })
        .closest('[data-testid="feature-tree-operation-item"]')?.className
    ).toContain('bg-primary/25')
    await act(async () => {
      owner.actor.send({
        type: 'Set selection',
        data: { selectionType: 'singleCodeCursor', selection: {} },
      })
    })
    expect(
      screen
        .getByRole('button', { name: /pillar Function call/ })
        .closest('[data-testid="feature-tree-operation-item"]')?.className
    ).not.toContain('bg-primary/25')
    fireEvent.contextMenu(
      screen.getByRole('button', { name: /pillar Function call/ })
    )
    expect(await screen.findByTestId('context-menu-delete')).toBeDisabled()
    expect(deleteSketch).not.toHaveBeenCalled()
    expect(view.editor.state.doc.toString()).toBe(doc)
  } finally {
    cleanupReact()
    code.destroy()
    execution.dispose()
    await opened.dispose()
  }
})

it('selects the owning callback call and blocks Remove when its cached range points at another row', async () => {
  const source = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(@height) {
  return helix(revolutions = 5, angleStart = 0, radius = 3mm, length = height, axis = Z)
}
a = map([5mm], f = post)
b = map([6mm], f = post)`
  const opened = await openMachineTestView('local', source)
  const { owner, view, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  const code = new EditorView({ doc: source, parent: document.body })
  Object.assign(behavior.view, { codeView: signal(code) })
  try {
    const calls = getAllOperations(execution.state.peek().operations).filter(
      isFunctionCallOperation
    )
    expect(calls).toHaveLength(2)
    const [first, second] = calls
    first.sourceRange = second.sourceRange
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    const firstRow = await screen.findByRole('button', {
      name: /a Function call/,
    })
    await act(async () => fireEvent.doubleClick(firstRow))
    expect(code.state.selection.main.head).toBe(source.indexOf('map([5mm]'))
    expect(screen.queryByRole('region', { name: /Edit post/ })).toBeNull()
    fireEvent.contextMenu(firstRow)
    expect(await screen.findByTestId('context-menu-delete')).toBeDisabled()
    await act(async () => owner.actor.send({ type: 'Delete selection' }))
    expect(view.editor.contents.peek()).toBe(source)
  } finally {
    cleanupReact()
    code.destroy()
    execution.dispose()
    await opened.dispose()
  }
})

it('removes a Unicode-prefixed call from its menu without touching an earlier sketch', async () => {
  const source = `@settings(kclVersion = 3.0)
fn post(height) {
  h = height * 2
  return h
}
// ééééééééééééééééééééééé
s = sketch(on = XY) {}
a = post(height = 100)
keep = 1`
  const opened = await openMachineTestView('local', source)
  const { owner, view, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    const call = 'post(height = 100)'
    const byteStart = new TextEncoder().encode(
      source.slice(0, source.indexOf(call))
    ).length
    const operation = getAllOperations(execution.state.peek().operations).find(
      isFunctionCallOperation
    )
    assert(operation)
    expect(operation.sourceRange[0]).toBe(byteStart)
    expect(byteStart).toBeGreaterThan(source.indexOf(call))
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    const deleteSketch = vi.spyOn(owner.model.rustContext, 'deleteSketch')
    const callRow = await screen.findByRole('button', {
      name: /a Function call/,
    })
    owner.model.setIsShiftDown(true)
    fireEvent.click(callRow)
    owner.model.setIsShiftDown(false)
    fireEvent.click(callRow)
    expect(owner.actor.getSnapshot().context.selectionRanges).toEqual({
      graphSelections: [],
      otherSelections: [],
    })
    fireEvent.contextMenu(
      screen.getByRole('button', { name: /a Function call/ })
    )
    expect(await screen.findByTestId('context-menu-delete')).toBeEnabled()
    await act(async () => owner.actor.send({ type: 'Delete selection' }))
    expect(deleteSketch).not.toHaveBeenCalled()
    expect(view.editor.contents.peek()).toBe(source)
    fireEvent.click(screen.getByTestId('context-menu-delete'))
    await waitFor(() =>
      expect(view.editor.contents.peek()).not.toContain(
        'a = post(height = 100)'
      )
    )
    expect(view.editor.contents.peek()).toContain('s = sketch(on = XY) {')
    expect(view.editor.contents.peek()).toContain('keep = 1')
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('clears a selected sketch when an unresolved function row is clicked', async () => {
  const source = `@settings(kclVersion = 3.0)
fn makeCoil(height) {
  return helix(revolutions = 5, angleStart = 0, radius = 3mm, length = height, axis = Z)
}
s = sketch(on = XY) { circle(center = [0mm, 0mm], start = [5mm, 0mm]) }
a = makeCoil(height = 10mm)`
  const opened = await openMachineTestView('local', source)
  const { owner, view, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    const operation = getAllOperations(execution.state.peek().operations).find(
      isFunctionCallOperation
    )
    assert(operation)
    operation.nodePath.steps = []
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    const sketch = [...owner.model.artifactGraph.values()].find(
      (artifact) => artifact.type === 'sketchBlock'
    )
    assert(sketch)
    await act(async () => {
      owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: {
            graphSelections: [{ artifact: sketch, codeRef: sketch.codeRef }],
            otherSelections: [],
          },
        },
      })
    })
    expect(
      owner.actor.getSnapshot().context.selectionRanges.graphSelections.length
    ).toBeGreaterThan(0)
    const deleteSketch = vi.spyOn(owner.model.rustContext, 'deleteSketch')
    fireEvent.click(
      screen.getByRole('button', { name: /makeCoil Function call/ })
    )
    expect(owner.actor.getSnapshot().context.selectionRanges).toEqual({
      graphSelections: [],
      otherSelections: [],
    })
    await act(async () => owner.actor.send({ type: 'Delete selection' }))
    expect(deleteSketch).not.toHaveBeenCalled()
    expect(view.editor.contents.peek()).toBe(source)
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it.each([
  ['without a final newline', ''],
  ['with a final newline', '\n'],
])('suggests only earlier scalars for a moved call %s', async (_, end) => {
  const opened = await openMachineTestView(
    'local',
    `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height, enabled, caption) {
  length = height * 2
  return length
}
earlier = 3mm
isVisible = true
title = "Post"
sizes = [1, 2]
pillar = post(height = 10mm, enabled = false, caption = "A")
later = 50mm
second = post(height = 40mm, enabled = true, caption = "B")${end}`
  )
  const { owner, view, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    const [first, second] = getAllOperations(
      execution.state.peek().operations
    ).filter(isFunctionCallOperation)
    first.sourceRange = second.sourceRange
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    fireEvent.doubleClick(
      await screen.findByRole('button', { name: /pillar Function call/ })
    )
    for (const name of [/height/i, /enabled/i, /caption/i]) {
      const field = await screen.findByRole('textbox', { name })
      const input = EditorView.findFromDOM(field)
      assert(input)
      await act(async () => {
        input.dispatch({
          changes: { from: 0, to: input.state.doc.length, insert: '' },
        })
      })
      input.focus()
      startCompletion(input)
      await waitFor(() =>
        expect(
          currentCompletions(input.state)
            .map(({ label }) => label)
            .sort()
        ).toEqual(['earlier', 'isVisible', 'title'])
      )
      closeCompletion(input)
    }
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('blocks object commands when a call has moved beyond its cached range', async () => {
  const opened = await openMachineTestView(
    'local',
    `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn makeCoil(height) {
  return helix(revolutions = 5, angleStart = 0, radius = 3mm, length = height, axis = Z)
}
coil = makeCoil( height = 10mm)`
  )
  const { owner, view, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    const operation = getAllOperations(execution.state.peek().operations).find(
      isFunctionCallOperation
    )
    assert(operation)
    // The operation may retain the range from before the space was inserted.
    operation.sourceRange = [
      operation.sourceRange[0],
      operation.sourceRange[1] - 1,
      operation.sourceRange[2],
    ]
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    fireEvent.contextMenu(
      await screen.findByRole('button', { name: /coil Function call/ })
    )
    expect(
      await screen.findByTestId('context-menu-set-appearance')
    ).toBeDisabled()
    expect(screen.getByTestId('context-menu-set-translate')).toBeDisabled()
    expect(screen.getByTestId('context-menu-set-rotate')).toBeDisabled()
    expect(screen.getByTestId('context-menu-set-scale')).toBeDisabled()
    expect(screen.getByTestId('context-menu-clone')).toBeDisabled()
    expect(screen.getByTestId('context-menu-delete')).toBeDisabled()
    expect(
      deps.commands.actor.getSnapshot().context.selectedCommand
    ).toBeUndefined()
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('does not show a global value for a shadowed function argument suggestion', async () => {
  const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) {
  h = height
  return h
}
width = 50mm
result = if true {
  width = 2mm
  post(height = 10mm)
} else { 0mm }`
  const opened = await openMachineTestView('local', code)
  const { owner, view, behavior, deps, native } = opened
  view.context.render = vi.fn(async () => {
    await native.execute({
      src: '/main.kcl',
      files: new Map([
        ['/main.kcl', new TextEncoder().encode(view.editor.contents.peek())],
      ]),
    })
  })
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    await act(async () =>
      render(
        <Suspense fallback={<p>Loading</p>}>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            revealSource={vi.fn()}
            fileOperations={deps.fileOperations}
            openModeling={vi.fn()}
          />
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    )
    fireEvent.doubleClick(
      await screen.findByRole('button', { name: /Function call/ })
    )
    const field = await screen.findByRole('textbox', { name: /height/i })
    const input = EditorView.findFromDOM(field)
    assert(input)
    await act(async () => {
      input.dispatch({
        changes: { from: 0, to: input.state.doc.length, insert: '' },
      })
    })
    input.focus()
    startCompletion(input)
    await waitFor(() =>
      expect(
        currentCompletions(input.state).map(({ label }) => label)
      ).toContain('width')
    )
    expect(
      currentCompletions(input.state).find(({ label }) => label === 'width')
        ?.detail
    ).toBeUndefined()
    closeCompletion(input)
    await act(async () => {
      input.dispatch({ changes: { from: 0, to: 0, insert: 'width' } })
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    })
    await waitFor(() =>
      expect(view.editor.contents.peek()).toContain('post(height = width)')
    )
    await waitFor(() =>
      expect(native.state.peek().variables.result).toMatchObject({ value: 2 })
    )
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('renders a submitted function edit from the shared document and reopens it', async () => {
  const code = `@settings(kclVersion = 3.0)
@(feature_tree = true)
fn post(height) { return height }
pillar = post(height = 10mm)
last = 30mm`
  const opened = await openMachineTestView('local', code)
  const { owner, view, native, behavior, scene, deps, invalidated } = opened
  let replacement: MachineModelingOwner | undefined
  const disposers: Array<() => void> = []
  try {
    const makeCodeView = () =>
      createCodeSurface(
        {
          editor: view.editor,
          instance: behavior.view,
          onDispose: (dispose) => disposers.push(dispose),
        },
        signal([]),
        (run) => run()
      ).view
    const firstCode = makeCodeView()
    const secondCode = makeCodeView()
    const lastStart = code.indexOf('last')
    firstCode.dispatch({ selection: { anchor: code.indexOf('pillar') } })
    secondCode.dispatch({
      selection: { anchor: lastStart, head: lastStart + 4 },
    })
    Object.assign(behavior.settings.current.value.textEditor, {
      automaticallyRender: { current: false },
    })
    const operation = getAllOperations(
      owner.model.lastSuccessfulOperations
    ).find(isFunctionCallOperation)
    assert(operation)
    const revision = native.executionRevision.peek()
    const renderModel = vi.fn(async () => {
      await owner.dispose()
      await native.execute({
        src: '/main.kcl',
        files: new Map([
          ['/main.kcl', new TextEncoder().encode(view.editor.contents.peek())],
        ]),
      })
    })
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: owner.model,
      owningView: {
        editor: view.editor,
        render: renderModel,
        isCurrent: () => true,
      },
    })
    if (edit instanceof Error) throw edit
    const value = await getKclCommandValue(
      '120mm',
      await owner.model.wasmInstancePromise,
      owner.rust
    )
    const values = { argument0: value }
    expect(
      await edit.command.reviewValidation?.({
        ...deps.commands.actor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeUndefined()
    expect(await runCommand(edit.command, values)).toBeUndefined()
    const edited = code.replace('post(height = 10mm)', 'post(height = 120mm)')
    expect(view.editor.contents.peek()).toBe(edited)
    expect(firstCode.state.selection.main.head).toBe(code.indexOf('pillar'))
    expect(secondCode.state.selection.main.from).toBe(edited.indexOf('last'))
    expect(secondCode.state.selection.main.to).toBe(edited.indexOf('last') + 4)
    expect(renderModel).toHaveBeenCalledOnce()
    expect(native.executionRevision.peek()).toBe(revision + 1)
    expect(native.state.peek().variables.pillar).toMatchObject({ value: 120 })
    const next = await openMachineModelingOwner(
      behavior,
      scene,
      deps,
      invalidated
    )
    if (next instanceof Error) throw next
    replacement = next
    const nextOperation = getAllOperations(
      next.model.lastSuccessfulOperations
    ).find(isFunctionCallOperation)
    assert(nextOperation)
    const reopened = await prepareToEditFunctionCall({
      operation: nextOperation,
      kclManager: next.model,
      owningView: {
        editor: view.editor,
        render: renderModel,
        isCurrent: () => true,
      },
    })
    if (reopened instanceof Error) throw reopened
    expect(reopened.argDefaultValues).toEqual({ argument0: '120mm' })
    expect(view.editor.undo()).toBe(true)
    expect(view.editor.contents.peek()).toBe(code)
    expect(secondCode.state.selection.main.from).toBe(lastStart)
    expect(view.editor.redo()).toBe(true)
    expect(view.editor.contents.peek()).toBe(edited)
    expect(secondCode.state.selection.main.from).toBe(edited.indexOf('last'))
  } finally {
    for (const dispose of disposers.toReversed()) dispose()
    await replacement?.dispose()
    await opened.dispose()
  }
})

it('rejects a prepared function edit when an imported source makes the view stale', async () => {
  const code = `@settings(kclVersion = 3.0)
import post from "post.kcl"
pillar = post(height = 10mm)`
  const definition = `@settings(kclVersion = 3.0)
@(feature_tree = true)
export fn post(height) { return height }`
  const opened = await openMachineTestView('local', code, {
    imports: { '/post.kcl': definition },
  })
  const { owner, view, native, behavior, scene } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.context.viewExecution.state,
  })
  try {
    const operation = getAllOperations(
      owner.model.lastSuccessfulOperations
    ).find(isFunctionCallOperation)
    assert(operation)
    expect(execution.state.peek().readOnly).toBe(false)
    const renderModel = vi.fn(async () => {})
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: owner.model,
      owningView: {
        editor: view.editor,
        render: renderModel,
        isCurrent: () =>
          !execution.state.peek().readOnly &&
          behavior.scene.peek() === scene &&
          owner.actor.getSnapshot().status === 'active',
      },
    })
    if (edit instanceof Error) throw edit
    const value = await getKclCommandValue(
      '20mm',
      await owner.model.wasmInstancePromise,
      owner.rust
    )
    const values = { argument0: value }
    expect(
      await edit.command.reviewValidation?.({
        ...opened.deps.commands.actor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeUndefined()
    const history = undoDepth(view.editor.state)
    const revision = native.executionRevision.peek()
    // An imported-file change marks this view stale even if main.kcl is untouched.
    view.areaState.value = { ...view.areaState.peek(), stale: true }
    expect(execution.state.peek().readOnly).toBe(true)
    expect(await runCommand(edit.command, values)).toBeInstanceOf(Error)
    expect(view.editor.contents.peek()).toBe(code)
    expect(undoDepth(view.editor.state)).toBe(history)
    expect(native.executionRevision.peek()).toBe(revision)
    expect(renderModel).not.toHaveBeenCalled()
    expect(
      await edit.command.reviewValidation?.({
        ...opened.deps.commands.actor.getSnapshot().context,
        argumentsToSubmit: values,
      })
    ).toBeInstanceOf(Error)
  } finally {
    execution.dispose()
    await opened.dispose()
  }
})

it('keeps selection changes in one Modeling view separate from its sibling', async () => {
  const first = await openMachineTestView()
  const second = await openMachineTestView()
  try {
    first.owner.actor.send({
      type: 'Set selection',
      data: {
        selectionType: 'enginePrimitiveSelection',
        selection: {
          type: 'enginePrimitive',
          entityId: 'native-edge',
          primitiveIndex: 0,
          primitiveType: 'edge',
        },
      },
    })
    expect(first.view.context.selection.items.peek()).toEqual([
      expect.objectContaining({
        kind: 'engine-primitive',
        selection: expect.objectContaining({ entityId: 'native-edge' }),
      }),
    ])
    expect(second.view.context.selection.items.peek()).toEqual([])
    first.view.context.selection.clear()
    expect(first.view.context.selection.items.peek()).toEqual([])
  } finally {
    await first.dispose()
    await second.dispose()
  }
})

it('uses the project path to reveal source for imported geometry', async () => {
  const modulePath = '/project/parts/main.kcl'
  const moduleSource = `@settings(kclVersion = 3.0)
export profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
  const view = await openMachineTestView(
    'streamed',
    '@settings(kclVersion = 3.0)\nimport profile from "./parts/main.kcl"\nresult = profile',
    {
      sourcePath: '/project/main.kcl',
      imports: { [modulePath]: moduleSource },
    }
  )
  try {
    const segment = [...view.native.state.peek().artifactGraph.values()].find(
      (artifact) => artifact.type === 'segment'
    )
    assert(segment)
    view.owner.actor.send({
      type: 'Set selection',
      data: {
        selectionType: 'completeSelection',
        selection: {
          graphSelections: [{ codeRef: segment.codeRef }],
          otherSelections: [],
        },
      },
    })
    const revealSource = vi.fn(async () => {})
    const actions = machinePresentation(view.owner, {
      ...view.behavior,
      revealSource,
    }).selectionActions.value
    assert(actions.revealSource)
    await actions.revealSource()

    expect(revealSource).toHaveBeenCalledWith(
      expect.objectContaining({ path: modulePath, source: moduleSource })
    )
  } finally {
    await view.dispose()
  }
})

it('starts a sketch from the selected plane in the originating Modeling view', async () => {
  const first = await openMachineTestView()
  const second = await openMachineTestView()
  try {
    const plane = first.owner.rust.defaultPlanes?.xy
    assert(plane)
    first.owner.actor.send({
      type: 'Set selection',
      data: {
        selectionType: 'completeSelection',
        selection: {
          graphSelections: [],
          otherSelections: [{ name: 'XY', id: plane }],
        },
      },
    })
    const actions = machinePresentation(first.owner, first.behavior)
      .selectionActions.value
    assert(actions.startSketch)

    first.view.editor.readOnly.value = true
    actions.startSketch()
    expect(first.owner.actor.getSnapshot().matches('idle')).toBe(true)

    first.view.editor.readOnly.value = false
    second.owner.commandSource.activate()
    actions.startSketch()
    expect(first.owner.actor.getSnapshot().matches('idle')).toBe(false)
    expect(first.owner.actor.getSnapshot().matches('Sketch no face')).toBe(
      false
    )
    expect(second.owner.actor.getSnapshot().matches('idle')).toBe(true)
  } finally {
    await first.dispose()
    await second.dispose()
  }
})

it('hands scene picking to a dialog and returns it to the machine when the dialog closes', async () => {
  const first = await openMachineTestView()
  const second = await openMachineTestView()
  try {
    const dialog = first.scene.selection.beginPicking({ arguments: [] })
    if (dialog instanceof Error) throw dialog
    first.scene.sceneInfra.modelingSend({ type: 'Enter sketch' })
    expect(first.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    dialog.close()
    first.owner.actor.send({ type: 'Enter sketch' })
    expect(first.owner.modelingSnapshot.peek().matches('Sketch no face')).toBe(
      true
    )
    expect(second.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    first.owner.actor.send({ type: 'Cancel' })
    expect(first.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
  } finally {
    await first.dispose()
    await second.dispose()
  }
})

it('shares machine edits with its document and rejects late writes after the owner closes', async () => {
  const first = await openMachineTestView()
  const second = await openMachineTestView()
  try {
    first.owner.model.updateCodeEditor(
      '@settings(kclVersion = 3.0)\nanswer = 84',
      { shouldWriteToDisk: false, shouldSyncRust: false }
    )
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 84'
    )
    expect(second.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
    expect(first.invalidated).not.toHaveBeenCalled()
    first.owner.model.undo()
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
    await first.owner.dispose()
    expect(first.scene.selection.pickingEnabled.peek()).toBe(true)
    first.owner.model.updateCodeEditor('stale callback')
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
  } finally {
    await first.dispose()
    await second.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'uses the current context’s selection and returns from Sketch without retiring its owner in %s',
  async (presentation) => {
    const view = await openMachineTestView(
      presentation,
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
    )
    const interactions = view.view.context.interactions
    const selection = view.view.context.selection
    try {
      expect(interactions.active.peek()?.id).toBe('kcl.modeling')
      expect(interactions.busy.peek()).toBe(false)
      view.owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'enginePrimitiveSelection',
          selection: {
            type: 'enginePrimitive',
            entityId: 'model-edge',
            primitiveIndex: 0,
            primitiveType: 'edge',
          },
        },
      })
      expect(selection.items.peek()[0]?.kind).toBe('engine-primitive')
      await interactions.exit()
      expect(interactions.active.peek()?.id).toBe('kcl.modeling')
      expect(selection.items.peek()).toHaveLength(1)
      view.owner.actor.send({ type: 'Enter sketch' })
      expect(interactions.active.peek()?.id).toBe('kcl.sketch')
      // Acquiring a plane still uses ordinary model picking.
      expect(selection.items.peek()[0]?.kind).toBe('engine-primitive')
      await interactions.exit()
      expect(interactions.active.peek()?.id).toBe('kcl.modeling')
      const sketch = [...view.owner.model.artifactGraph.values()].find(
        (artifact) => artifact.type === 'sketchBlock'
      )
      assert(sketch)
      view.owner.actor.send({
        type: 'Edit sketch solve',
        data: { artifactId: sketch.id },
      })
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
        ).toBe(true)
      )
      const child = view.owner.actor.getSnapshot().children.sketchSolveMachine
      assert(child)
      const objects =
        view.owner.sketchSnapshot.peek()?.context.sketchExecOutcome
          ?.sceneGraphDelta.new_graph.objects
      const circle = objects?.find(
        (object) =>
          object.kind.type === 'Segment' &&
          object.kind.segment.type === 'Circle'
      )
      assert(circle)
      child.send({
        type: 'update selected ids',
        data: { selectedIds: [circle.id], replaceExistingSelection: true },
      })
      expect(selection.items.peek()).toEqual([
        expect.objectContaining({ kind: 'sketch', id: circle.id }),
      ])
      selection.clear()
      expect(view.owner.sketchSnapshot.peek()?.context.selectedIds).toEqual([])
      view.owner.actor.send({
        type: 'equip tool',
        data: { tool: 'circleTool' },
      })
      await interactions.exit()
      expect(interactions.active.peek()?.id).toBe('kcl.modeling')
      expect(view.owner.actor.getSnapshot().status).toBe('active')
      expect(view.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
      view.owner.model.updateCodeEditor(
        view.owner.model.code + '\nanswer = 84',
        {
          shouldExecute: false,
          shouldWriteToDisk: false,
          shouldSyncRust: false,
        }
      )
      expect(view.view.editor.contents.peek()).toContain('answer = 84')
      await view.owner.dispose()
      expect(interactions.active.peek()).toBeUndefined()
      expect(selection.items.peek()).toEqual([])
      expect(selection.canClear.peek()).toBe(false)
      expect(view.owner.actor.getSnapshot().status).toBe('stopped')
    } finally {
      await view.dispose()
    }
  }
)

it.each([
  { presentation: 'local', hover: false },
  { presentation: 'local', hover: true },
  { presentation: 'streamed', hover: false },
  { presentation: 'streamed', hover: true },
] as const)(
  'keeps committed spline points on sketch exit in $presentation (preview fourth point: $hover)',
  async ({ presentation, hover }) => {
    const view = await openMachineTestView(
      presentation,
      '@settings(kclVersion = 3.0, experimentalFeatures = allow)\nanswer = 42'
    )
    try {
      const { owner } = view
      const { sceneInfra } = owner.scene
      const { interactions, wasm } = view.view.context
      const source = () => view.view.editor.contents.peek()
      owner.actor.send({ type: 'Enter sketch' })
      const plane = owner.rust.defaultPlanes?.xy
      assert(plane)
      owner.actor.send({ type: 'Select sketch solve plane', data: plane })
      await vi.waitFor(() =>
        expect(owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
          true
        )
      )
      owner.actor.send({ type: 'equip tool', data: { tool: 'splineTool' } })

      async function place(x: number, y: number, preview = false) {
        const intersectionPoint = {
          twoD: new Vector2(x, y),
          threeD: new Vector3(x, y, 0),
        }
        if (preview) {
          const move = sceneInfra.onMoveCallback
          await move({
            intersectionPoint,
            mouseEvent: new MouseEvent('mousemove', { shiftKey: true }),
            intersects: [],
          })
          await vi.waitFor(() => expect(source()).toContain(`var ${x}`))
          return
        }
        const click = sceneInfra.onClickCallback
        const mouseEvent = new MouseEvent('click', {
          button: 0,
          detail: 1,
          shiftKey: true,
        })
        Object.defineProperty(mouseEvent, 'which', { value: 1 })
        await click({
          intersectionPoint,
          mouseEvent,
          intersects: [],
          wasmInstance: await wasm,
        })
        await vi.waitFor(() =>
          expect(sceneInfra.onClickCallback).not.toBe(click)
        )
      }

      await place(10, 10)
      await place(20, 20)
      await place(30, 10, true)
      // Confirm at a different position so the preview cannot pass for the committed edit.
      await place(31, 10)
      await vi.waitFor(() => expect(source()).toContain('var 31'))
      const committed = source()
      expect(committed).toContain('controlPointSpline(')
      if (hover) await place(40, 25, true)
      await interactions.exit()
      expect(interactions.active.peek()?.id).toBe('kcl.modeling')
      expect(source()).toBe(committed)
    } finally {
      await view.dispose()
    }
  }
)

function circlePlacement(owner: MachineModelingOwner) {
  const attached = vi.spyOn(owner.scene.sceneInfra, 'setCallbacks')
  return async function placeCircle() {
    for (const x of [10, 20]) {
      const click = attached.mock.lastCall?.[0].onClick
      expect(click).toBeDefined()
      const mouseEvent = new MouseEvent('click', {
        button: 0,
        shiftKey: true,
      })
      Object.defineProperty(mouseEvent, 'which', { value: 1 })
      await click!({
        wasmInstance: owner.modelingSnapshot.peek().context.wasmInstance,
        mouseEvent,
        intersectionPoint: {
          twoD: new Vector2(x, 10),
          threeD: new Vector3(x, 10, 0),
        },
        intersects: [],
      })
      await vi.waitFor(() => {
        const draft = owner.sketchSnapshot.peek()?.context.draftEntities
        if (x === 10) expect(draft?.segmentIds.length).toBeGreaterThan(0)
        else expect(draft).toBeUndefined()
      })
    }
  }
}

it.each(
  (['streamed', 'local'] as const).flatMap((presentation) =>
    (
      [
        'circle',
        'line',
        'point',
        'cornerRect',
        'centerRect',
        'angledRect',
        'centerArc',
        'threePointArc',
        'spline',
        'tangentialArc',
      ] as const
    ).map((shape) => ({
      presentation,
      shape,
    }))
  )
)(
  'creates an undoable $shape in $presentation presentation',
  async ({ presentation, shape }) => {
    const unit = presentation === 'local' ? 'in' : 'mm'
    const view = await openMachineTestView(
      presentation,
      `@settings(kclVersion = 3.0, defaultLengthUnit = ${unit}${shape === 'spline' ? ', experimentalFeatures = allow' : ''})\nanswer = 42`
    )
    try {
      const { owner } = view
      owner.actor.send({ type: 'Enter sketch' })
      const plane = owner.rust.defaultPlanes?.xy
      expect(plane).toBeDefined()
      owner.actor.send({ type: 'Select sketch solve plane', data: plane! })
      await vi.waitFor(
        () =>
          expect(owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
            true
          ),
        { timeout: 10000 }
      )
      const attached = vi.spyOn(owner.scene.sceneInfra, 'setCallbacks')
      async function pick(x: number, y: number, detail = 1) {
        const click = attached.mock.lastCall?.[0].onClick
        expect(click).toBeDefined()
        const mouseEvent = new MouseEvent('click', {
          button: 0,
          detail,
          shiftKey: true,
        })
        Object.defineProperty(mouseEvent, 'which', { value: 1 })
        await click!({
          wasmInstance: owner.modelingSnapshot.peek().context.wasmInstance,
          mouseEvent,
          intersectionPoint: {
            twoD: new Vector2(x, y),
            threeD: new Vector3(x, y, 0),
          },
          intersects: [],
        })

        return click
      }
      if (shape === 'tangentialArc') {
        owner.actor.send({ type: 'equip tool', data: { tool: 'lineTool' } })
        await pick(10, 10)
        await vi.waitFor(() =>
          expect(
            owner.sketchSnapshot.peek()?.context.draftEntities
          ).toBeDefined()
        )
        await pick(20, 10, 2)
        await vi.waitFor(() =>
          expect(
            owner.sketchSnapshot.peek()?.context.draftEntities
          ).toBeUndefined()
        )
        expect(view.view.context.executor.editor.contents.peek()).toContain(
          'line('
        )
      }
      const before = view.view.context.executor.editor.contents.peek()
      owner.actor.send({
        type: 'equip tool',
        data: { tool: `${shape}Tool` as const },
      })
      await vi.waitFor(() =>
        expect(owner.sketchSnapshot.peek()?.context.sketchSolveToolName).toBe(
          `${shape}Tool`
        )
      )
      const rect = shape.endsWith('Rect')
      const arc = shape.endsWith('Arc')
      const geometry =
        shape === 'spline'
          ? 'controlPointSpline'
          : rect
            ? 'line'
            : arc
              ? 'arc'
              : shape
      const clicks =
        shape === 'point'
          ? [10]
          : shape === 'tangentialArc'
            ? [20, 30]
            : shape === 'spline' || arc || shape === 'angledRect'
              ? [10, 20, 30]
              : [10, 20]
      for (const x of clicks) {
        const y =
          (shape === 'spline' && x === 20) ||
          (rect && x === 20) ||
          (arc && x === 30)
            ? 20
            : 10
        if (shape === 'spline' && x === 30) {
          const move = attached.mock.lastCall?.[0].onMove as (
            arg: unknown
          ) => void
          move({
            intersectionPoint: { twoD: new Vector2(30, 10) },
            mouseEvent: new MouseEvent('mousemove', { shiftKey: true }),
          })
          await vi.waitFor(() =>
            expect(
              owner.sketchSnapshot.peek()?.context.draftEntities
            ).toBeDefined()
          )
        }
        const click = await pick(x, y, shape === 'line' && x === 20 ? 2 : 1)
        await vi.waitFor(() => {
          const sketch = owner.sketchSnapshot.peek()?.context
          if (shape === 'spline') {
            if (x < 30) expect(sketch?.draftEntities).toBeUndefined()
            else expect(attached.mock.lastCall?.[0].onClick).not.toBe(click)
          } else if (shape === 'threePointArc' && x === 20)
            expect(sketch?.draftEntities?.segmentIds.length).toBe(3)
          else if (shape === 'centerArc' && x === 10) {
            expect(attached.mock.lastCall?.[0].onClick).not.toBe(click)
            expect(sketch?.draftEntities).toBeUndefined()
          } else if (x !== clicks.at(-1))
            expect(sketch?.draftEntities?.segmentIds.length).toBeGreaterThan(0)
          else expect(sketch?.draftEntities).toBeUndefined()
        })
      }
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toContain(
          geometry + '('
        )
      )
      if (shape === 'spline') {
        owner.sketchSnapshot.peek()?.context.activeTool?.escape()
        await vi.waitFor(() =>
          expect(
            owner.sketchSnapshot.peek()?.context.draftEntities
          ).toBeUndefined()
        )
      }
      expect(view.view.editor.contents.peek()).toContain(`var 10${unit}`)
      owner.model.undo()
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toBe(before)
      )
      owner.model.redo()
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toContain(
          geometry + '('
        )
      )
      await owner.dispose()
      expect(view.view.editor.undo()).toBe(true)
      expect(view.view.editor.contents.peek()).toBe(before)
      expect(view.view.editor.redo()).toBe(true)
      expect(view.view.editor.contents.peek()).toContain(geometry + '(')
    } finally {
      await view.dispose()
    }
  }
)

it.each(['streamed', 'local'] as const)(
  'keeps modeling commands available after a failed machine execution in %s presentation',
  async (presentation) => {
    const first = await openMachineTestView(presentation)
    await first.owner.dispose()
    const host = createMachineModelingHost(() => first.behavior, first.deps)
    try {
      await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
      const original = host.owner.peek()!
      const target = first.scene.selection.model.peek()
      original.model.dispatchEvent(
        new CustomEvent(KclManagerEvents.ExecutionDone, {
          detail: { successful: false, isInterrupted: false, hasErrors: true },
        })
      )
      expect(first.native.failed.peek()).toBe(true)
      expect(first.scene.selection.model.peek()).toBeNull()
      expect(host.owner.peek()).toBe(original)
      expect(original.actor.getSnapshot().status).toBe('active')
      original.commandSource.activate()
      first.commandEnv.commands.send({
        type: 'Find and select command',
        data: { name: 'Extrude', groupId: 'modeling' },
      })
      await vi.waitFor(() =>
        expect(
          first.commandEnv.commands.actor.getSnapshot().context.selectedCommand
            ?.machineActor
        ).toBe(original.actor)
      )
      first.commandEnv.commands.send({ type: 'Close' })
      original.model.dispatchEvent(
        new CustomEvent(KclManagerEvents.ExecutionDone, {
          detail: { successful: true, isInterrupted: false, hasErrors: false },
        })
      )
      expect(first.scene.selection.model.peek()).not.toBeNull()
      expect(first.scene.selection.model.peek()).not.toBe(target)
      expect(host.owner.peek()).toBe(original)
    } finally {
      await host.dispose()
      await first.dispose()
    }
  }
)

it.each([
  {
    path: '/main.kcl',
    title: 'Mounting bracket',
    expected: 'Mounting bracket.step',
  },
  { path: '/main.kcl', title: '   ', expected: 'project-folder.step' },
  {
    path: '/parts/main.kcl',
    title: 'Mounting bracket',
    expected: 'parts.step',
  },
  { path: '/bracket.kcl', title: 'Mounting bracket', expected: 'bracket.step' },
])(
  'exports $path as $expected using the existing machine naming rules',
  async ({ path, title, expected }) => {
    const view = await openMachineTestView('streamed', undefined, {
      sourcePath: path,
    })
    await view.owner.dispose()
    const projects = createProjectSessionService({
      readFile: vi.fn(async () => new Uint8Array()),
      writeFile: vi.fn(async () => {}),
    })
    const opening = projects.openProject({
      contents: { name: 'project-folder', path: '/', children: [] },
      metadata: { title, readWriteAccess: true },
    })
    const metadata = createMachineProjectMetadata(opening)
    const result = await openMachineModelingOwner(
      view.behavior,
      view.scene,
      { ...view.deps, ...metadata },
      view.invalidated
    )
    assert(!(result instanceof Error))
    try {
      vi.mocked(browserSaveFile).mockClear()
      vi.spyOn(result.rust, 'export').mockResolvedValue([
        { name: 'engine-output.step', contents: new Uint8Array([1, 2, 3]) },
      ])
      result.actor.send({
        type: 'Export',
        data: { type: 'step', up: 'y', scale: 'mm' },
      })
      await vi.waitFor(() => expect(browserSaveFile).toHaveBeenCalled())
      expect(vi.mocked(browserSaveFile).mock.lastCall?.[1]).toBe(expected)
    } finally {
      await result.dispose()
      await view.dispose()
    }
  }
)
it('exports the view selected when the local Modeling tab submitted its request', async () => {
  let selected: Record<string, boolean> | undefined
  const view = await openMachineTestView(
    'local',
    `@settings(kclVersion = 3.0)
plane = offsetPlane(XY, offset = 10mm)
hide(plane)
front = view::named(
  "Front",
  camera = view::oriented(view::Orientation::Front),
  baseline = view::Visibility::Show,
)
`,
    { linked: true, activeViewVisibility: () => selected }
  )
  const { owner, native, setObjectsHidden } = view
  const blocked = Promise.withResolvers<undefined>()
  try {
    const state = native.state.peek()
    const plane = state.variables.plane
    assert(plane?.type === 'Plane')
    view.getObjectsHidden.mockResolvedValue(new Map([[plane.value.id, true]]))
    selected = state.namedViews?.batch.namedViews[0]?.visibility
    assert(selected)
    const context = await native.nativeContextHost.create()
    const write = vi
      .spyOn(context, 'export')
      .mockResolvedValue([
        { name: 'model.step', contents: new Uint8Array([1, 2, 3]) },
      ])
    const previous = native.nativeContextHost.run(() => blocked.promise)
    vi.mocked(browserSaveFile).mockClear()
    owner.actor.send({
      type: 'Export',
      data: { type: 'step', up: 'y', scale: 'mm' },
    })
    selected = undefined
    expect(setObjectsHidden).not.toHaveBeenCalled()
    blocked.resolve(undefined)
    await previous
    await vi.waitFor(() => expect(browserSaveFile).toHaveBeenCalledOnce())
    expect(setObjectsHidden.mock.calls).toEqual([
      [new Map([[plane.value.id, false]])],
      [new Map([[plane.value.id, true]])],
    ])
    expect(write).toHaveBeenCalledOnce()
    expect(JSON.parse(write.mock.calls[0][0]).views).toHaveProperty('Front')
    expect(write.mock.invocationCallOrder[0]).toBeGreaterThan(
      setObjectsHidden.mock.invocationCallOrder[0]
    )
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(
      setObjectsHidden.mock.invocationCallOrder[1]
    )
  } finally {
    blocked.resolve(undefined)
    await view.dispose()
  }
})

it('includes only reachable KCL imports when exporting an executor-owned project', async () => {
  const source =
    '@settings(kclVersion = 3.0)\nimport depth from "depth.kcl"\nanswer = depth\n'
  const dependency = '@settings(kclVersion = 3.0)\nexport depth = 5mm\n'
  const view = await openMachineTestView('streamed', source, {
    sourcePath: '/project/main.kcl',
    imports: {
      '/project/depth.kcl': dependency,
      '/project/scratch.kcl': 'unrelated = 1',
    },
  })
  try {
    view.owner.model.systemDeps.project = signal(
      createProjectForTest('/project')
    )
    const bundle = await gatherKclProjectSource(view.owner.model)
    expect(bundle.entrypoint).toBe('main.kcl')
    expect(
      bundle.files.map(({ path, contents }) => [
        path,
        new TextDecoder().decode(Uint8Array.from(contents)),
      ])
    ).toEqual([
      ['main.kcl', source],
      ['depth.kcl', dependency],
    ])
  } finally {
    await view.dispose()
  }
})

it('uses updated project metadata on the next export without replacing the machine', async () => {
  const view = await openMachineTestView()
  await view.owner.dispose()
  const projects = createProjectSessionService({
    readFile: vi.fn(async () => new Uint8Array()),
    writeFile: vi.fn(async () => {}),
  })
  const opening = projects.openProject({
    contents: { name: 'project-folder', path: '/', children: [] },
    metadata: { title: 'Original title', readWriteAccess: true },
  })
  const metadata = createMachineProjectMetadata(opening)
  const owner = await openMachineModelingOwner(
    view.behavior,
    view.scene,
    { ...view.deps, ...metadata },
    view.invalidated
  )
  assert(!(owner instanceof Error))
  try {
    vi.mocked(browserSaveFile).mockClear()
    vi.spyOn(owner.rust, 'export').mockResolvedValue([
      { name: 'engine-output.step', contents: new Uint8Array([1]) },
    ])
    projects.updateMetadata(opening, { title: 'Renamed project' })
    owner.actor.send({
      type: 'Export',
      data: { type: 'step', up: 'y', scale: 'mm' },
    })
    await vi.waitFor(() => expect(browserSaveFile).toHaveBeenCalled())
    expect(vi.mocked(browserSaveFile).mock.lastCall?.[1]).toBe(
      'Renamed project.step'
    )
    expect(owner.model.systemDeps.project.peek()?.title).toBe('Renamed project')
    owner.scene.machineInput.manager.started = true
    const execution = vi
      .spyOn(owner.rust, 'execute')
      .mockResolvedValue(view.native.state.peek())
    owner.model.updateCodeEditor('@settings(kclVersion = 3.0)\nanswer = 84', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    await owner.model.executeCode()
    expect(execution).toHaveBeenCalledOnce()
    expect(owner.model.lastSuccessfulCode).toContain('answer = 84')
    expect(owner.model.captureProjectThumbnail).toBeUndefined()
  } finally {
    await owner.dispose()
    await view.dispose()
  }
})

it('keeps waiting for a sketch plane when a newer source replaces the model', async () => {
  const view = await openMachineTestView()
  await view.owner.dispose()
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const original = host.owner.peek()!
    original.actor.send({ type: 'Enter sketch' })
    expect(original.actor.getSnapshot().matches('Sketch no face')).toBe(true)

    const code = '@settings(kclVersion = 3.0)\nwidth = 2'
    view.view.editor.dispatch({
      changes: { from: 0, to: view.view.editor.state.doc.length, insert: code },
    })
    await view.native.execute({
      src: '/main.kcl',
      files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
    })
    await vi.waitFor(() => expect(host.owner.peek()?.model.code).toBe(code))
    const replacement = host.owner.peek()!
    expect(replacement).not.toBe(original)
    expect(replacement.actor.getSnapshot().matches('Sketch no face')).toBe(true)
    replacement.actor.send({
      type: 'Select sketch solve plane',
      data: replacement.rust.defaultPlanes!.xy,
    })
    await vi.waitFor(() =>
      expect(replacement.actor.getSnapshot().matches('sketchSolveMode')).toBe(
        true
      )
    )
  } finally {
    await host.dispose()
    await view.dispose()
  }
})

it('retires the old machine before external re-execution and creates a new owner without touching a sibling view', async () => {
  const first = await openMachineTestView(),
    second = await openMachineTestView()
  await first.owner.dispose()
  const host = createMachineModelingHost(() => first.behavior, first.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const old = host.owner.peek()!
    const { document } = machineBehavior(host, first.behavior)
    assert(document)
    const previous = document.peek()
    assert(previous)
    expect(previous.editor).not.toBe(old.model)
    expect(previous.editor.code).toBe(old.model.code)
    expect(document.peek()?.editor).toBe(previous.editor)
    const code = '@settings(kclVersion = 3.0)\nanswer = 84'
    first.view.editor.dispatch({
      changes: {
        from: 0,
        to: first.view.editor.state.doc.length,
        insert: code,
      },
    })
    await first.native.execute({
      src: '/main.kcl',
      files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
    })
    await vi.waitFor(() => {
      expect(host.owner.peek()).toBeDefined()
      expect(host.owner.peek()).not.toBe(old)
    })
    expect(old.actor.getSnapshot().status).toBe('stopped')
    expect(previous.signal.aborted).toBe(true)
    expect(document.peek()?.editor).not.toBe(previous.editor)
    expect(document.peek()?.editor.code).toBe(code)
    expect(host.owner.peek()!.model.code).toBe(code)
    old.model.updateCodeEditor('late old edit')
    expect(first.view.editor.contents.peek()).toBe(code)
    expect(second.owner.actor.getSnapshot().status).toBe('active')
    expect(second.view.editor.contents.peek()).toContain('answer = 42')
  } finally {
    await host.dispose()
    await first.dispose()
    await second.dispose()
  }
})

it.each(['replay', 'new capture'])(
  'restores parked geometry only for the original source snapshot (%s)',
  async (input) => {
    const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
    const original = await openMachineTestView('local', code)
    const replacement = await openMachineTestView('local', code)
    await original.owner.dispose()
    await replacement.owner.dispose()
    let parked = false
    const host = createMachineModelingHost(
      () => ({ ...original.behavior, isSceneParked: () => parked }),
      original.deps
    )
    try {
      await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
      const owner = host.owner.peek()!
      const sources = original.native.sources.peek()
      assert(sources)
      await replacement.native.execute(
        input === 'replay'
          ? sources
          : { ...sources, files: new Map(sources.files) }
      )
      const graph = original.native.state.peek().artifactGraph
      const segment = [...graph.values()].find(({ type }) => type === 'segment')
      assert(segment?.type === 'segment')
      const codeRef = segment.codeRef
      const replacementState = replacement.native.state.peek()
      const replacementGraph = new Map(replacementState.artifactGraph)
      const replacementSegment = [...replacementGraph.values()].find(
        ({ type }) => type === 'segment'
      )
      assert(replacementSegment)
      // The mock engine supplies sketch segments. Add both caps of one sweep
      // so the two faces deliberately resolve to the same source range.
      function addCaps(target: typeof graph, endId: string) {
        const sweepId = `sweep-${endId}`
        target.set('profile', {
          type: 'path',
          id: 'profile',
          subType: 'region',
          codeRef,
          planeId: 'plane',
          segIds: [],
          sweepId,
          trajectorySweepId: null,
          consumed: true,
        })
        target.set(sweepId, {
          type: 'sweep',
          id: sweepId,
          subType: 'extrusion',
          codeRef,
          pathId: 'profile',
          surfaceIds: ['base', endId],
          edgeIds: [],
          method: 'merge',
          trajectoryId: null,
          consumed: false,
        })
        for (const subType of ['start', 'end'] as const) {
          const id = subType === 'start' ? 'base' : endId
          target.set(id, {
            type: 'cap',
            id,
            subType,
            sweepId,
            pathIds: [],
            edgeCutEdgeIds: [],
            cmdId: 'command',
            faceCodeRef: codeRef,
          })
        }
      }
      addCaps(graph, 'old-end')
      addCaps(replacementGraph, 'new-end')
      const cap = graph.get('old-end')
      assert(cap)
      const replayed = {
        ...replacementSegment,
        id: '7738ac3a-a658-4e20-887b-de64645d02f9',
      }
      replacementGraph.delete(replacementSegment.id)
      replacementGraph.set(replayed.id, replayed)
      replacement.native.state.value = {
        ...replacementState,
        artifactGraph: replacementGraph,
      }
      owner.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: {
            otherSelections: [],
            graphSelections: [
              { artifact: segment, codeRef },
              { artifact: cap, codeRef },
              // A Bodies row sends a solid reference and code range without an artifact.
              {
                entityRef: { type: 'solid3d', solid3d_id: 'sweep-old-end' },
                codeRef,
              },
            ],
          },
        },
      })
      parked = true
      original.view.context.session.resource.value = undefined
      expect(host.owner.peek()).toBeUndefined()
      parked = false
      original.view.context.session.resource.value = replacement.scene
      await vi.waitFor(() => {
        const selected = host.owner.peek()?.actor.getSnapshot().context
          .selectionRanges.graphSelections
        expect(selected?.map(({ artifact }) => artifact?.id)).toEqual(
          input === 'replay' ? [replayed.id, 'new-end', 'sweep-new-end'] : []
        )
      })
    } finally {
      await host.dispose()
      await original.dispose()
      await replacement.dispose()
    }
  }
)

it('renders the machine-backed Modeling view and cancels plane picking without looking up global owners', async () => {
  const view = await openMachineTestView()
  await view.owner.dispose()
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  view.view.context.behavior = machineBehavior(host, view.behavior)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    vi.mocked(useApp).mockClear()
    vi.mocked(useSingletons).mockClear()
    render(<KclScene context={view.view.context} />)
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Modeling tools',
    })
    const picking = view.scene.selection.beginPicking({ arguments: [] })
    if (picking instanceof Error) throw picking
    await act(async () => {
      view.scene.sceneInfra.modelingSend({ type: 'Enter sketch' })
    })
    expect(host.owner.peek()?.modelingSnapshot.peek().matches('idle')).toBe(
      true
    )
    picking.close()
    fireEvent.pointerDown(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    )
    fireEvent.click(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    )
    await screen.findByText('Select a plane or face to start sketching.')
    fireEvent.click(
      within(toolbar).getByRole('button', { name: /Cancel Sketch/i })
    )
    expect(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    ).toBeInTheDocument()
    expect(useApp).not.toHaveBeenCalled()
    expect(useSingletons).not.toHaveBeenCalled()
  } finally {
    cleanupReact()
    await host.dispose()
    await view.dispose()
  }
})

it('returns to the compact Home toolbar after canceling or exiting a sketch', async () => {
  const { view, scene, behavior, owner, dispose } = await openMachineTestView()
  view.preview.value = true
  const start = () => screen.getByRole('button', { name: 'Start Sketch' })
  try {
    await act(async () => {
      render(
        <Suspense>
          <MachineModelingView owner={owner} context={behavior} />
        </Suspense>
      )
    })
    expect(screen.getByRole('button', { name: 'More' })).toBeEnabled()
    fireEvent.click(start())
    fireEvent.click(
      await screen.findByRole('button', { name: 'Cancel Sketch' })
    )
    expect(screen.getByRole('button', { name: 'More' })).toBeEnabled()

    fireEvent.click(start())
    await screen.findByText('Select a plane or face to start sketching.')
    const planes = owner.rust.defaultPlanes
    assert(planes)
    await act(async () => {
      scene.sceneInfra.modelingSend({
        type: 'Select sketch solve plane',
        data: planes.xy,
      })
    })
    await vi.waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Center Circle' })
      ).toBeEnabled()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Exit Sketch' }))
    await vi.waitFor(() => expect(start()).toBeEnabled())
    expect(screen.getByRole('button', { name: 'More' })).toBeEnabled()
    expect(owner.commandDefinitions.peek()).toHaveLength(0)
    act(() => {
      view.editor.readOnly.value = true
    })
    expect(screen.queryByRole('button', { name: 'Start Sketch' })).toBeNull()
  } finally {
    cleanupReact()
    await dispose()
  }
})

it('toggles the full Home toolbar and promotes matching tools when collapsed', async () => {
  const { view, scene, behavior, owner, dispose } = await openMachineTestView()
  view.preview.value = true
  try {
    await act(async () => {
      render(<MachineModelingView owner={owner} context={behavior} />)
    })
    const toolbar = () =>
      within(screen.getByRole('toolbar', { name: 'Modeling tools' }))
    const start = () => toolbar().getByRole('button', { name: 'Start Sketch' })
    const more = () => toolbar().getByRole('button', { name: 'More' })
    const less = () => toolbar().getByRole('button', { name: 'Less' })
    expect(more()).toHaveAttribute('aria-expanded', 'false')
    expect(toolbar().queryByRole('button', { name: 'Extrude' })).toBeNull()
    fireEvent.click(more())
    expect(less()).toHaveAttribute('aria-expanded', 'true')
    expect(toolbar().getByRole('button', { name: 'Fillet' })).toBeEnabled()
    expect(
      toolbar().getByRole('button', { name: 'Start Sketch' })
    ).toBeEnabled()
    fireEvent.click(toolbar().getByRole('button', { name: 'Extrude' }))
    const selected = owner.commands.actor.getSnapshot().context.selectedCommand
    expect(selected?.name).toBe('Extrude')
    expect(selected?.machineActor).toBe(owner.actor)
    await act(async () => owner.commands.send({ type: 'Close' }))
    fireEvent.click(less())
    expect(more()).toHaveAttribute('aria-expanded', 'false')
    expect(toolbar().queryByRole('button', { name: 'Fillet' })).toBeNull()

    await act(async () => {
      scene.sceneInfra.modelingSend({
        type: 'Set selection',
        data: {
          selectionType: 'engineRegionSelection',
          selection: {
            type: 'engineRegion',
            id: 'region',
            sketchId: '00000000-0000-4000-8000-000000000001',
            point: { x: 0, y: 0 },
          },
        },
      })
    })
    const extrude = toolbar().getByRole('button', {
      name: 'Extrude',
    })
    const visibleButtons = toolbar().getAllByRole('button')
    expect(visibleButtons[0]).toBe(start())
    expect(visibleButtons[1]).toBe(extrude)
    expect(visibleButtons.at(-1)).toBe(more())
    expect(toolbar().queryByRole('button', { name: 'Fillet' })).toBeNull()
  } finally {
    cleanupReact()
    await dispose()
  }
})

it('refreshes existing sketch origin colors when the scene theme changes without executing again', async () => {
  const view = await openMachineTestView('local')
  try {
    view.scene.sceneInfra.theme = Themes.Light
    view.owner.actor.send({ type: 'Enter sketch' })
    view.owner.actor.send({
      type: 'Select sketch solve plane',
      data: view.owner.rust.defaultPlanes!.xy,
    })
    await vi.waitFor(() =>
      expect(
        view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
      ).toBe(true)
    )
    const origin =
      view.owner.model.sceneEntitiesManager.sketchSolveGroup.getObjectByName(
        SKETCH_SOLVE_ORIGIN_SPRITE
      )
    if (!(origin instanceof Sprite))
      throw new Error('Expected sketch origin sprite')
    const darkViewportTexture = origin.material.map
    const execute = vi.spyOn(view.owner.model, 'executeCode')
    view.scene.sceneInfra.theme = Themes.Dark
    expect(origin.material.map).not.toBe(darkViewportTexture)
    expect(execute).not.toHaveBeenCalled()
    view.scene.sceneInfra.theme = Themes.Light
    expect(origin.material.map).toBe(darkViewportTexture)
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
  } finally {
    await view.dispose()
  }
})

it('offers hidden base planes while creating an offset and restores them on cancel', async () => {
  const view = await openMachineTestView('local')
  try {
    const planes = view.view.context.interactions.active.peek()!.defaultPlanes
    view.owner.actor.send({
      type: 'Toggle default plane visibility',
      planeId: view.owner.rust.defaultPlanes!.xy,
      planeKey: 'xy',
    })
    const before = planes.peek()
    expect(before.xy).toBe(false)
    view.owner.commandSource.activate()
    view.commandEnv.commands.send({
      type: 'Find and select command',
      data: { name: 'Offset plane', groupId: 'modeling' },
    })
    await vi.waitFor(() =>
      expect(planes.peek()).toEqual({ xy: true, xz: true, yz: true })
    )
    view.commandEnv.commands.send({ type: 'Close' })
    await vi.waitFor(() => expect(planes.peek()).toEqual(before))
  } finally {
    await view.dispose()
  }
})

it('opens modeling dialogs from the toolbar, hotkey, and shared command catalogue', async () => {
  const view = await openMachineTestView('local')
  view.view.context.behavior = {
    presentation: signal(machinePresentation(view.owner, view.behavior)),
    error: signal(undefined),
  }
  try {
    render(<KclScene context={view.view.context} />)
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Modeling tools',
    })
    fireEvent.pointerDown(
      within(toolbar).getByRole('button', { name: /^Extrude/ })
    )
    fireEvent.click(within(toolbar).getByRole('button', { name: /^Extrude/ }))
    await screen.findByRole('region', { name: 'Extrude' })
    await vi.waitFor(() =>
      expect(view.scene.selection.pickingArgument.peek()).toBeDefined()
    )
    const shared = view.commandEnv.commands.actor
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    await vi.waitFor(() =>
      expect(view.scene.selection.pickingArgument.peek()).toBeUndefined()
    )
    act(() => view.scene.sceneInfra.renderer.domElement.focus())
    fireEvent.keyDown(view.scene.sceneInfra.renderer.domElement, {
      key: 'e',
      bubbles: true,
    })
    await screen.findByRole('region', { name: 'Extrude' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    expect(
      shared
        .getSnapshot()
        .context.commands.some(
          (command) => command.groupId === 'modeling' && command.name === 'Loft'
        )
    ).toBe(true)
    await act(async () =>
      view.commandEnv.commands.send({
        type: 'Find and select command',
        data: { name: 'Loft', groupId: 'modeling' },
      })
    )
    await screen.findByRole('region', { name: 'Loft' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
  } finally {
    cleanupReact()
    await view.dispose()
  }
})

it('honors shortcut recording, remapped chords, and viewport availability through the global keymap', async () => {
  const view = await openMachineTestView('local')
  view.view.context.behavior = {
    presentation: signal(machinePresentation(view.owner, view.behavior)),
    error: signal(undefined),
  }
  const outside = document.createElement('button')
  document.body.append(outside)
  try {
    render(<KclScene context={view.view.context} />)
    await screen.findByRole('toolbar', { name: 'Modeling tools' })
    const canvas = view.scene.sceneInfra.renderer.domElement
    const shared = view.commandEnv.commands.actor
    const keymap = view.commandEnv.keymap
    act(() => canvas.focus())
    const resume = keymap.suspendListening()
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    resume()
    await act(async () =>
      keymap.savePersistedKeymap({
        version: KEYMAP_SCHEMA_VERSION,
        bindings: [
          {
            command: 'modeling:Extrude',
            keystrokes: ['g', 'e'],
            when: ['mode-modeling'],
          },
        ],
      })
    )
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    fireEvent.keyDown(canvas, { key: 'g', bubbles: true })
    expect(keymap.partialMatch.peek()).toBe(true)
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
    expect(keymap.partialMatch.peek()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => canvas.focus())
    act(() => outside.focus())
    fireEvent.keyDown(outside, { key: 'g', bubbles: true })
    fireEvent.keyDown(outside, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    expect(keymap.partialMatch.peek()).toBe(false)
  } finally {
    outside.remove()
    cleanupReact()
    await view.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'adds and toggles dialog picks with Shift and prefers a newer linked Code pick in %s',
  async (presentation) => {
    const view = await openMachineTestView(
      presentation,
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [30, 0], start = [40, 0])
}`
    )
    view.view.context.behavior = {
      presentation: signal(machinePresentation(view.owner, view.behavior)),
      error: signal(undefined),
    }
    const bridge = testCorrespondenceBridge()
    const pointQueryGate = Promise.withResolvers<undefined>()
    try {
      const code = Symbol('Code')
      bridge.registerCode({
        id: code,
        editor: view.view.editor,
        decorate: () => {},
      })
      bridge.registerModel({
        id: Symbol('Modeling'),
        context: view.view.context,
      })
      const segments = [...view.owner.model.artifactGraph.values()].filter(
        (artifact) => artifact.type === 'segment'
      )
      expect(segments).toHaveLength(2)
      render(<KclScene context={view.view.context} />)
      const toolbar = await screen.findByRole('toolbar', {
        name: 'Modeling tools',
      })
      await act(async () => {
        fireEvent.pointerDown(
          within(toolbar).getByRole('button', { name: /^Extrude/ })
        )
        fireEvent.click(
          within(toolbar).getByRole('button', { name: /^Extrude/ })
        )
      })
      const profiles = await screen.findByRole('group', {
        name: 'Profiles selections',
      })
      const canvas = view.scene.sceneInfra.renderer.domElement
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 640, 360)
      )
      let pickedIndex = 0
      let deferPointQuery = false
      const query = vi.spyOn(
        view.scene.machineInput.manager,
        'sendSceneCommand'
      )
      const ordinaryCommand = query.getMockImplementation()!
      query.mockImplementation((request) => {
        if (
          request.type !== 'modeling_cmd_req' ||
          request.cmd.type !== 'query_entity_type_with_point'
        )
          return ordinaryCommand(request)
        const segment = segments[pickedIndex]
        const reply = (): WebSocketResponse => ({
          success: true,
          resp: {
            type: 'modeling',
            data: {
              modeling_response: {
                type: 'query_entity_type_with_point',
                data: {
                  reference: {
                    type: 'segment',
                    segment_id: segment.id,
                    path_id: segment.pathId,
                  },
                },
              },
            },
          },
        })
        return deferPointQuery
          ? pointQueryGate.promise.then(reply)
          : Promise.resolve(reply())
      })
      const pick = async (index: number) => {
        pickedIndex = index
        await act(async () => {
          fireEvent.pointerUp(canvas, { button: 0, clientX: 100, clientY: 100 })
        })
      }
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(1)
      )
      fireEvent.keyDown(window, { key: 'Shift', shiftKey: true })
      await pick(1)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(2)
      )
      expect(
        within(profiles).getAllByRole('button', { name: /Remove/ })
      ).toHaveLength(2)
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(1)
      )
      fireEvent.keyUp(window, { key: 'Shift' })
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot
            .peek()
            .context.selectionRanges.graphSelections.map(
              (selection) => selection.entityRef
            )
        ).toEqual([
          {
            type: 'segment',
            segment_id: segments[0].id,
            path_id: segments[0].pathId,
          },
        ])
      )
      expect(
        within(profiles).getAllByRole('button', { name: /Remove/ })
      ).toHaveLength(1)

      deferPointQuery = true
      await pick(0)
      await act(async () => {
        bridge.selectCode(code, [segments[1].codeRef.range])
      })
      expect(bridge.error.peek()).toBeUndefined()
      const expectSecondProfile = () =>
        expect(
          view.owner.modelingSnapshot
            .peek()
            .context.selectionRanges.graphSelections.map(
              (selection) => selection.entityRef
            )
        ).toEqual([
          {
            type: 'segment',
            segment_id: segments[1].id,
            path_id: segments[1].pathId,
          },
        ])
      expectSecondProfile()
      await act(async () => pointQueryGate.resolve(undefined))
      expectSecondProfile()
    } finally {
      pointQueryGate.resolve(undefined)
      bridge.dispose()
      fireEvent.keyUp(window, { key: 'Shift' })
      cleanupReact()
      await view.dispose()
    }
  }
)

it('routes commands to the focused view and preserves an open palette or dialog target', async () => {
  const first = await openMachineTestView()
  const second = await openMachineTestView('local', undefined, {
    sharedCommands: first.commandEnv,
  })
  first.view.context.behavior = {
    presentation: signal(machinePresentation(first.owner, first.behavior)),
    error: signal(undefined),
  }
  second.view.context.behavior = {
    presentation: signal(machinePresentation(second.owner, second.behavior)),
    error: signal(undefined),
  }
  const paletteInput = document.createElement('input')
  document.body.append(paletteInput)
  try {
    render(
      <>
        <KclScene context={first.view.context} />
        <KclScene context={second.view.context} />
      </>
    )
    await vi.waitFor(() =>
      expect(
        screen.getAllByRole('toolbar', { name: 'Modeling tools' })
      ).toHaveLength(2)
    )
    const firstCanvas = first.scene.sceneInfra.renderer.domElement
    const secondCanvas = second.scene.sceneInfra.renderer.domElement
    const shared = first.owner.commands.actor
    act(() => firstCanvas.focus())
    fireEvent.keyDown(firstCanvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    act(() => secondCanvas.focus())
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => secondCanvas.focus())
    fireEvent.keyDown(secondCanvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      second.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => firstCanvas.focus())
    act(() => first.owner.commands.send({ type: 'Open' }))
    act(() => paletteInput.focus())
    await act(async () =>
      first.owner.commands.send({
        type: 'Find and select command',
        data: { name: 'Loft', groupId: 'modeling' },
      })
    )
    await screen.findByRole('region', { name: 'Loft' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    await act(async () => second.owner.dispose())
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    expect(shared.getSnapshot().matches('Closed')).toBe(false)
    await act(async () => first.owner.dispose())
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    expect(shared.getSnapshot().status).toBe('active')
  } finally {
    paletteInput.remove()
    cleanupReact()
    await second.dispose()
    await first.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'double-clicks existing sketch geometry through the machine canvas in %s',
  async (presentation) => {
    const view = await openMachineTestView(
      presentation,
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
    )
    try {
      const segment = [...view.owner.model.artifactGraph.values()].find(
        (artifact) => artifact.type === 'segment'
      )
      expect(segment?.type).toBe('segment')
      if (!segment || segment.type !== 'segment')
        throw new Error('Expected native sketch segment')
      const send = vi.spyOn(view.scene.machineInput.manager, 'sendSceneCommand')
      const ordinaryCommand = send.getMockImplementation()!
      const picked = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'query_entity_type_with_point',
              data: {
                reference: {
                  type: 'segment',
                  segment_id: segment.id,
                  path_id: segment.pathId,
                },
              },
            },
          },
        },
      } as WebSocketResponse
      send.mockImplementation((request) =>
        request.type === 'modeling_cmd_req' &&
        request.cmd.type === 'query_entity_type_with_point'
          ? Promise.resolve(picked)
          : ordinaryCommand(request)
      )
      vi.spyOn(
        view.scene.sceneInfra.renderer.domElement,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(0, 0, 640, 360))
      const mouseEvent = new MouseEvent('mouseup', {
        button: 0,
        detail: 2,
        clientX: 100,
        clientY: 100,
      })
      Object.defineProperty(mouseEvent, 'which', { value: 1 })
      await view.scene.sceneInfra.onClickCallback({
        mouseEvent,
        wasmInstance: view.owner.modelingSnapshot.peek().context.wasmInstance,
        intersects: [],
      })
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
        ).toBe(true)
      )
    } finally {
      await view.dispose()
    }
  }
)

it.each(['streamed', 'local'] as const)(
  'replaces retired sketch graphics before orienting a new sketch plane in %s',
  async (presentation) => {
    const view = await openMachineTestView(presentation)
    let replacement: typeof view.owner | undefined
    try {
      view.owner.actor.send({ type: 'Enter sketch' })
      view.owner.actor.send({
        type: 'Select sketch solve plane',
        data: view.owner.rust.defaultPlanes!.xy,
      })
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
        ).toBe(true)
      )
      const oldEntities = view.owner.model.sceneEntitiesManager
      const oldCamera = vi.spyOn(oldEntities, 'onCamChange')
      view.owner.actor.send({ type: 'Exit sketch' })
      await vi.waitFor(() =>
        expect(view.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
      )
      await view.owner.dispose()
      expect(
        view.scene.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
      ).toBeUndefined()
      expect(
        view.scene.sceneInfra.scene.getObjectByName(RAYCASTABLE_PLANE)
      ).toBeUndefined()
      const code = view.view.editor.contents.peek()
      await view.native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
      })
      const next = await openMachineModelingOwner(
        view.behavior,
        view.scene,
        view.deps,
        view.invalidated
      )
      if (next instanceof Error) throw next
      replacement = next
      next.actor.send({ type: 'Enter sketch' })
      next.actor.send({
        type: 'Select sketch solve plane',
        data: next.rust.defaultPlanes!.yz,
      })
      await vi.waitFor(() =>
        expect(next.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
          true
        )
      )
      const rendered =
        view.scene.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
      expect(rendered).toBe(next.model.sceneEntitiesManager.sketchSolveGroup)
      expect(rendered!.children.length).toBeGreaterThan(0)
      const normal = new Vector3(0, 0, 1).applyQuaternion(rendered!.quaternion)
      expect(Math.abs(normal.x)).toBeCloseTo(1)
      expect(normal.y).toBeCloseTo(0)
      expect(normal.z).toBeCloseTo(0)
      oldCamera.mockClear()
      view.scene.sceneInfra.camControls.cameraChange.dispatch()
      view.scene.sceneInfra.baseUnitChange.dispatch()
      expect(oldCamera).not.toHaveBeenCalled()
    } finally {
      await replacement?.dispose()
      await view.dispose()
    }
  }
)

it.each(['streamed', 'local'] as const)(
  'ignores a retired owner’s point query while accepting new clicks in %s',
  async (presentation) => {
    const view = await openMachineTestView(presentation)
    let replacement: typeof view.owner | undefined
    const response = Promise.withResolvers<WebSocketResponse>()
    const requestStarted = vi.fn()
    const manager = view.scene.machineInput.manager
    const send = vi.spyOn(manager, 'sendSceneCommand')
    const ordinaryCommand = send.getMockImplementation()!
    send.mockImplementation((request) => {
      if (
        request.type === 'modeling_cmd_req' &&
        request.cmd.type === 'query_entity_type_with_point'
      ) {
        requestStarted()
        return response.promise
      }
      return ordinaryCommand(request)
    })
    const canvas = view.scene.sceneInfra.renderer.domElement
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 640, 360)
    )
    const emptyPick = {
      type: 'query_entity_type_with_point' as const,
      data: {},
    }
    const emptyReply: WebSocketResponse = {
      success: true,
      resp: { type: 'modeling', data: { modeling_response: emptyPick } },
    }
    // Reliable replies resolve their request and notify the connection's current
    // subscribers. Exercise both paths, including subscribers added after the click.
    const broadcastReply = () => {
      for (const callback of Object.values(
        manager.subscriptions.query_entity_type_with_point ?? {}
      ))
        callback(emptyPick)
    }
    try {
      fireEvent.pointerUp(canvas, { button: 0, clientX: 100, clientY: 100 })
      await vi.waitFor(() => expect(requestStarted).toHaveBeenCalledOnce())
      await view.owner.dispose()
      const next = await openMachineModelingOwner(
        view.behavior,
        view.scene,
        view.deps,
        view.invalidated
      )
      assert(!(next instanceof Error))
      replacement = next
      next.actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'enginePrimitiveSelection',
          selection: {
            type: 'enginePrimitive',
            entityId: 'new-owner-edge',
            primitiveIndex: 0,
            primitiveType: 'edge',
          },
        },
      })
      expect(view.view.context.selection.items.peek()).toHaveLength(1)
      response.resolve(emptyReply)
      broadcastReply()
      // Wait for selection interpretation's asynchronous continuation as well
      // as the original request, without relying on a timing sleep.
      await response.promise
      await Promise.resolve()
      await Promise.resolve()
      expect(view.view.context.selection.items.peek()).toEqual([
        expect.objectContaining({
          kind: 'engine-primitive',
          selection: expect.objectContaining({ entityId: 'new-owner-edge' }),
        }),
      ])
      fireEvent.pointerUp(canvas, { button: 0, clientX: 100, clientY: 100 })
      await vi.waitFor(() => expect(requestStarted).toHaveBeenCalledTimes(2))
      broadcastReply()
      await vi.waitFor(() =>
        expect(view.view.context.selection.items.peek()).toEqual([])
      )
    } finally {
      response.resolve(emptyReply)
      await replacement?.dispose()
      await view.dispose()
    }
  }
)

it('does not deliver a delayed double-click to a replacement machine owner', async () => {
  const view = await openMachineTestView(
    'streamed',
    `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
  )
  let replacement: typeof view.owner | undefined
  const response = Promise.withResolvers<WebSocketResponse>()
  try {
    const segment = [...view.owner.model.artifactGraph.values()].find(
      (artifact) => artifact.type === 'segment'
    )
    if (!segment || segment.type !== 'segment')
      throw new Error('Expected native sketch segment')
    const send = vi.spyOn(view.scene.machineInput.manager, 'sendSceneCommand')
    const ordinary = send.getMockImplementation()!
    const queried = vi.fn()
    send.mockImplementation((request) => {
      if (
        request.type === 'modeling_cmd_req' &&
        request.cmd.type === 'query_entity_type_with_point'
      ) {
        queried()
        return response.promise
      }
      return ordinary(request)
    })
    vi.spyOn(
      view.scene.sceneInfra.renderer.domElement,
      'getBoundingClientRect'
    ).mockReturnValue(new DOMRect(0, 0, 640, 360))
    const mouseEvent = new MouseEvent('mouseup', { button: 0, detail: 2 })
    Object.defineProperty(mouseEvent, 'which', { value: 1 })
    const activation = view.scene.sceneInfra.onClickCallback({
      mouseEvent,
      wasmInstance: view.owner.modelingSnapshot.peek().context.wasmInstance,
      intersects: [],
    })
    await vi.waitFor(() => expect(queried).toHaveBeenCalledOnce())
    await view.owner.dispose()
    const next = await openMachineModelingOwner(
      view.behavior,
      view.scene,
      view.deps,
      view.invalidated
    )
    if (next instanceof Error) throw next
    replacement = next
    response.resolve({
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'query_entity_type_with_point',
            data: {
              reference: {
                type: 'segment',
                segment_id: segment.id,
                path_id: segment.pathId,
              },
            },
          },
        },
      },
    })
    await activation
    expect(next.modelingSnapshot.peek().matches('idle')).toBe(true)
    expect(next.sketchSnapshot.peek()).toBeUndefined()
  } finally {
    response.resolve({ success: false, errors: [] })
    await replacement?.dispose()
    await view.dispose()
  }
})

it('uses the shared Render action and follows its remapped or unbound shortcut in the toolbar', async () => {
  const view = await openMachineTestView()
  const renderModel = vi.spyOn(view.view.context, 'render').mockResolvedValue()
  const legacyExecute = vi
    .spyOn(view.owner.model, 'executeCode')
    .mockResolvedValue()
  view.view.editor.readOnly.value = true
  const keymap = view.commandEnv.keymap
  await keymap.addUserBinding({
    command: KCL_RENDER_COMMAND,
    when: [KCL_RENDER_SCOPE],
    keystrokes: ['q'],
  })
  try {
    await act(async () => {
      render(
        <Suspense fallback={<p>Loading modeling view</p>}>
          <MachineModelingView owner={view.owner} context={view.behavior} />
        </Suspense>
      )
    })
    expect(
      await screen.findByRole('button', { name: /Start Sketch/i })
    ).toBeDisabled()
    expect(screen.queryByText(/Render your changes/)).not.toBeInTheDocument()
    await act(async () => {
      view.view.editor.readOnly.value = false
      Object.assign(view.behavior.settings.current.value.textEditor, {
        automaticallyRender: { current: false },
      })
      view.owner.model.hasEditsSinceLastExecutionSignal.value = true
    })
    const execute = await screen.findByRole('button', { name: /Execute Q$/ })
    fireEvent.click(execute)
    expect(renderModel).toHaveBeenCalledOnce()
    expect(legacyExecute).not.toHaveBeenCalled()
    await act(async () =>
      keymap.addUserBinding({
        command: KCL_RENDER_COMMAND,
        when: [KCL_RENDER_SCOPE],
        keystrokes: ['w'],
      })
    )
    expect(execute).toHaveAccessibleName(/Execute W$/)
    const binding = findKeymapItemForCommand(
      keymap.keymap.value,
      KCL_RENDER_COMMAND,
      [KCL_RENDER_SCOPE]
    )
    assert(binding, 'Expected the remapped Render binding')
    await act(async () => keymap.unbind(binding))
    expect(execute).toHaveAccessibleName(/Execute$/)
    expect(execute.querySelector('kbd')).toBeNull()
  } finally {
    cleanupReact()
    renderModel.mockRestore()
    legacyExecute.mockRestore()
    await view.dispose()
  }
})

it('closes the palette when the prepared export loses its Modeling owner', async () => {
  const view = await openMachineTestView()
  try {
    const command = view.owner.modelExportActions.prepare('Export')
    assert(command)
    view.commandEnv.commands.send({ type: 'Open' })
    view.commandEnv.commands.send({ type: 'Select command', data: { command } })
    expect(
      view.commandEnv.commands.actor.getSnapshot().context.selectedCommand
        ?.machineActor
    ).toBe(view.owner.actor)
    await view.owner.dispose()
    expect(view.commandEnv.commands.actor.getSnapshot().matches('Closed')).toBe(
      true
    )
    expect(view.owner.modelExportActions.prepare('Export')).toBeUndefined()
  } finally {
    await view.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'lets Zookeeper hand off Center Circle in a named Home sketch and returns to preview on exit (%s)',
  async (presentation) => {
    const code = `@settings(kclVersion = 3.0)
other = sketch(on = XZ) {
  circle(center = [0, 0], start = [5, 0])
}
sketch001 = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [0, 0], start = [20, 0])
}`
    const { view, behavior, owner, dispose } = await openMachineTestView(
      presentation,
      code
    )
    view.preview.value = true
    try {
      expect(await owner.sketchToolbar('circleCenter', '')).toBeInstanceOf(
        Error
      )
      expect(
        await owner.sketchToolbar('circleCenter', 'missing')
      ).toBeInstanceOf(Error)
      view.editor.readOnly.value = true
      expect(
        await owner.sketchToolbar('circleCenter', 'sketch001')
      ).toBeInstanceOf(Error)
      view.editor.readOnly.value = false
      expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
      await act(async () => {
        render(
          <Suspense>
            <MachineModelingView owner={owner} context={behavior} />
          </Suspense>
        )
      })
      expect(screen.getByRole('button', { name: 'More' })).toBeEnabled()
      const placeCircle = circlePlacement(owner)
      await act(async () => {
        expect(
          await owner.sketchToolbar('circleCenter', 'sketch001')
        ).toBeUndefined()
      })
      expect(view.preview.peek()).toBe(true)
      expect(owner.actor.getSnapshot().context.sketchSolveToolName).toBe(
        'circleTool'
      )
      const sketch = owner.sketchSnapshot.peek()?.context
      expect(sketch?.activeTool).toBeDefined()
      expect(sketch?.draftEntities).toBeUndefined()
      const target = [...owner.model.artifactGraph.values()].find(
        (item) => item.type === 'sketchBlock' && item.standardPlane === 'xy'
      )
      assert(target?.type === 'sketchBlock')
      expect(owner.actor.getSnapshot().context.sketchSolveId).toBe(
        target.sketchId
      )
      expect(view.editor.contents.peek()).toBe(code)
      expect(await owner.sketchToolbar('circleCenter', 'other')).toBeInstanceOf(
        Error
      )
      expect(
        await screen.findByRole('button', { name: /Center Circle/i })
      ).toBeEnabled()
      await act(placeCircle)
      const [other, edited] = view.editor.contents.peek().split('sketch001 =')
      expect(other.match(/circle\(/g)).toHaveLength(1)
      expect(edited.match(/circle\(/g)).toHaveLength(3)
      await act(async () => {
        await view.context.interactions.exit()
      })
      expect(screen.getByRole('button', { name: 'More' })).toBeEnabled()
      expect(
        screen.queryByRole('button', { name: /Center Circle/i })
      ).toBeNull()
      expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
      expect(owner.commandDefinitions.peek()).toHaveLength(0)
    } finally {
      cleanupReact()
      await dispose()
    }
  }
)

it('lets Zookeeper start plane picking and cancel without creating geometry', async () => {
  const { owner, view, dispose } = await openMachineTestView()
  view.preview.value = true
  try {
    const before = view.editor.contents.peek()
    expect(await owner.sketchToolbar('start')).toBeUndefined()
    expect(owner.actor.getSnapshot().matches('Sketch no face')).toBe(true)
    expect(await owner.sketchToolbar('line')).toBeInstanceOf(Error)
    expect(await owner.sketchToolbar('cancel')).toBeUndefined()
    expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
    expect(view.editor.contents.peek()).toBe(before)
  } finally {
    await dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'hands off rectangles and switches through the available sketch toolbar on Home (%s)',
  async (presentation) => {
    const code =
      '@settings(kclVersion = 3.0)\nsketch001 = sketch(on = XY) {\n  circle(center = [0, 0], start = [10, 0])\n}'
    const { owner, view, dispose } = await openMachineTestView(
      presentation,
      code
    )
    view.preview.value = true
    const run = owner.sketchToolbar
    try {
      for (const tool of ['bogus', 'spline', 'exit', 'construction']) {
        expect(await run(tool)).toBeInstanceOf(Error)
        expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
      }
      expect(await run('cornerRectangle', 'sketch001')).toBeUndefined()
      expect(owner.actor.getSnapshot().context.sketchSolveToolName).toBe(
        'cornerRectTool'
      )
      expect(await run('cornerRectangle')).toBeUndefined()
      expect(await run('line', 'other')).toBeInstanceOf(Error)
      expect(owner.actor.getSnapshot().context.sketchSolveToolName).toBe(
        'cornerRectTool'
      )
      expect(await run('start')).toBeInstanceOf(Error)
      const buttons = owner.toolbarConfig.sketchSolve.items.flatMap((item) =>
        item === 'break' ? [] : 'array' in item ? item.array : [item]
      )
      for (const button of buttons) {
        if (button.id === 'sketch-exit' || button.id === 'construction')
          continue
        const key = button.command?.split('.').at(-1)
        assert(key)
        expect(await run(key), key).toBeUndefined()
        expect(button.isActive?.(owner.actor.getSnapshot()), key).toBe(true)
      }
      expect(view.editor.contents.peek()).toBe(code)
      expect(await run('exit')).toBeUndefined()
      await vi.waitFor(() =>
        expect(owner.actor.getSnapshot().matches('idle')).toBe(true)
      )
      expect(owner.preview.peek()).toBe(true)
    } finally {
      await dispose()
    }
  }
)

it('keeps Home geometry selectable for Zookeeper while blocking direct modeling edits', async () => {
  const { view, scene, behavior, owner, dispose } = await openMachineTestView()
  const presentation = machinePresentation(owner, behavior)
  try {
    view.preview.value = true
    expect(
      owner.commandDefinitions.value.filter((command) => !command.disabled)
    ).toEqual([])
    expect(scene.selection.pickingEnabled.value).toBe(true)
    scene.sceneInfra.modelingSend({ type: 'Enter sketch' })
    expect(owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    scene.sceneInfra.modelingSend({
      type: 'Set selection',
      data: {
        selectionType: 'enginePrimitiveSelection',
        selection: {
          type: 'enginePrimitive',
          entityId: 'native-edge',
          primitiveIndex: 0,
          primitiveType: 'edge',
        },
      },
    })
    expect(
      owner.modelingSnapshot.peek().context.selectionRanges.otherSelections
    ).toEqual([expect.objectContaining({ entityId: 'native-edge' })])
    expect(presentation.selectionActions.value).toEqual({})
    owner.model.updateCodeEditor('@settings(kclVersion = 3.0)\nanswer = 84', {
      shouldWriteToDisk: false,
      shouldSyncRust: false,
    })
    expect(view.editor.contents.peek()).toContain('answer = 84')
    view.preview.value = false
    expect(
      owner.commandDefinitions.value.some((command) => !command.disabled)
    ).toBe(true)
  } finally {
    await dispose()
  }
})

it('keeps model export available in a read-only project without enabling editing commands', async () => {
  const view = await openMachineTestView()
  await view.owner.dispose()
  view.view.editor.readOnly.value = true
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const owner = host.owner.peek()
    assert(owner)
    const command = owner.modelExportActions.prepare('Export')
    assert(command)
    expect(command.disabled).toBe(false)
    expect(
      owner.commandDefinitions.peek().every((command) => command.disabled)
    ).toBe(true)
    const exported = vi
      .spyOn(owner.rust, 'export')
      .mockResolvedValue([
        { name: 'model.step', contents: new Uint8Array([1, 2, 3]) },
      ])
    view.commandEnv.commands.send({ type: 'Open' })
    view.commandEnv.commands.send({ type: 'Select command', data: { command } })
    expect(
      view.commandEnv.commands.actor.getSnapshot().context.selectedCommand
        ?.machineActor
    ).toBe(owner.actor)
    await runCommand(command, { type: 'step', up: 'y', scale: 'mm' })
    await vi.waitFor(() => expect(exported).toHaveBeenCalled())
    owner.model.updateCodeEditor('disallowed edit')
    expect(view.view.editor.contents.peek()).toContain('answer = 42')
  } finally {
    await host.dispose()
    await view.dispose()
  }
})

it('retires an active interaction when editing becomes read-only and reopens only export commands', async () => {
  const view = await openMachineTestView()
  await view.owner.dispose()
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const editingOwner = host.owner.peek()
    assert(editingOwner)
    editingOwner.actor.send({ type: 'Enter sketch' })
    await vi.waitFor(() =>
      expect(
        editingOwner.modelingSnapshot.peek().matches('Sketch no face')
      ).toBe(true)
    )
    expect(editingOwner.modelExportActions.disabledReason('Export')).toMatch(
      /finish or cancel/i
    )
    view.view.editor.readOnly.value = true
    await vi.waitFor(() => {
      expect(host.owner.peek()).toBeDefined()
      expect(host.owner.peek()).not.toBe(editingOwner)
    })
    const exportOwner = host.owner.peek()
    assert(exportOwner)
    expect(editingOwner.actor.getSnapshot().status).toBe('stopped')
    expect(exportOwner.modelingSnapshot.peek().matches('idle')).toBe(true)
    expect(
      exportOwner.commandDefinitions.peek().every((command) => command.disabled)
    ).toBe(true)
    expect(
      exportOwner.modelExportActions.disabledReason('Export')
    ).toBeUndefined()
    view.view.editor.readOnly.value = false
    await vi.waitFor(() => {
      expect(host.owner.peek()).toBeDefined()
      expect(host.owner.peek()).not.toBe(exportOwner)
    })
    expect(
      host.owner
        .peek()
        ?.commandDefinitions.peek()
        .find((command) => command.name === 'Extrude')?.disabled
    ).toBe(false)
  } finally {
    await host.dispose()
    await view.dispose()
  }
})

it('uses a committed Code pick as the profile for a subsequent Extrude command', async () => {
  const source = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle1 = circle(center = [0, 0], start = [10, 0])
}
region001 = region(segments = [profile.circle1])`
  const view = await openMachineTestView('streamed', source)
  view.view.context.behavior = {
    presentation: signal(machinePresentation(view.owner, view.behavior)),
    error: signal(undefined),
  }
  const bridge = testCorrespondenceBridge()
  try {
    const code = Symbol('Code')
    bridge.registerCode({
      id: code,
      editor: view.view.editor,
      decorate: () => {},
    })
    bridge.registerModel({ id: Symbol('Modeling'), context: view.view.context })
    render(<KclScene context={view.view.context} />)
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Modeling tools',
    })
    const offset = source.indexOf('region(')
    await act(async () => bridge.selectCode(code, [[offset, offset + 6, 0]]))
    await act(async () => {
      const button = within(toolbar).getByRole('button', { name: /^Extrude/ })
      fireEvent.pointerDown(button)
      fireEvent.click(button)
    })
    const profiles = await screen.findByRole('group', {
      name: 'Profiles selections',
    })
    await vi.waitFor(() => expect(profiles.textContent).toMatch(/1 region/i))
  } finally {
    bridge.dispose()
    cleanupReact()
    await view.dispose()
  }
})

it('highlights scene hover ranges in the mounted Code editor without moving its cursor', async () => {
  const source = '@settings(kclVersion = 3.0)\nradius = 42'
  const view = await openMachineTestView('streamed', source)
  const bridge = testCorrespondenceBridge()
  const code = new EditorView({ doc: source })
  const instance = view.behavior.view
  const dispose: Array<() => void> = []
  try {
    const codeView = signal<EditorView | undefined>(code)
    Object.assign(instance, { codeView })
    code.dispatch({
      effects: StateEffect.appendConfig.of(
        correspondenceCodeExtension(
          {
            instance,
            editor: view.view.editor,
            view: code,
            onDispose: (fn) => dispose.push(fn),
          },
          bridge.registrations
        )
      ),
    })
    const offset = source.indexOf('radius')
    const hovered = () =>
      code.dom.querySelector('[data-testid="hover-highlight"]')
    view.owner.model.setHighlightRange([[offset, offset + 6, 0]])
    expect(hovered()?.textContent).toBe('radius')
    expect(code.state.selection.main.head).toBe(0)
    view.owner.model.setHighlightRange([])
    expect(hovered()).toBeNull()
    view.owner.actor.send({
      type: 'Set selection',
      data: {
        selectionType: 'singleCodeCursor',
        selection: {
          codeRef: { range: [offset, offset + 6, 0], pathToNode: [] },
        },
      },
    })
    expect(code.state.selection.main.head).toBe(offset + 6)
  } finally {
    for (const fn of dispose) fn()
    bridge.dispose()
    code.destroy()
    await view.dispose()
  }
})

it('opens an edit in the originating Modeling view when the row loses focus during preparation', async () => {
  const opened = await openMachineTestView(
    'streamed',
    '@settings(kclVersion = 3.0)\naxisLength = 42'
  )
  const { view, owner, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.areaState,
  })
  try {
    await act(async () =>
      render(
        <>
          <button>Rail</button>
          <ModelingFeatureTree
            owner={owner}
            context={behavior}
            execution={execution.state}
            openModeling={() => {}}
            revealSource={async () => {}}
            fileOperations={deps.fileOperations}
          />
        </>
      )
    )
    const row = await screen.findByRole('button', { name: /axisLength/ })
    act(() => {
      row.focus()
      fireEvent.doubleClick(row)
      screen.getByRole('button', { name: 'Rail' }).focus()
    })
    await vi.waitFor(() =>
      expect(
        owner.commands.actor.getSnapshot().context.selectedCommand?.name
      ).toBe('parameter.edit')
    )

    const { commands } = owner
    const value = commands.actor.getSnapshot().context.argumentsToSubmit.value
    act(() => commands.send({ type: 'Submit argument', data: { value } }))
    await vi.waitFor(() =>
      expect(commands.actor.getSnapshot().matches('Review')).toBe(true)
    )
    const sibling = await openMachineTestView('local', undefined, {
      sharedCommands: opened.commandEnv,
    })
    const notify = vi.spyOn(toast, 'error').mockReturnValue('toast')
    try {
      await act(async () => sibling.owner.dispose())
      expect(commands.actor.getSnapshot().matches('Review')).toBe(true)
      expect(notify).not.toHaveBeenCalled()

      await act(async () => owner.dispose())
      expect(commands.actor.getSnapshot().matches('Closed')).toBe(true)
      expect(notify).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('Reopen the parameter to enter 42 again.')
      )
    } finally {
      notify.mockRestore()
      await sibling.dispose()
    }
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('highlights only the clicked Feature Tree row after a Unicode comment', async () => {
  const source = `@settings(kclVersion = 3.0)
// 🧩🧩🧩🧩🧩🧩
fn shelf(height) {
  return offsetPlane(XY, offset = height)
}
lower = shelf(height = 10mm)
upper = shelf(height = 20mm)`
  const opened = await openMachineTestView('streamed', source)
  const { view, owner, behavior, deps } = opened
  const execution = observeFeatureTreeExecution({
    editor: view.editor,
    scene: view.context.session.resource,
    execution: view.areaState,
  })
  try {
    await act(async () =>
      render(
        <ModelingFeatureTree
          owner={owner}
          context={behavior}
          execution={execution.state}
          openModeling={() => {}}
          revealSource={async () => {}}
          fileOperations={deps.fileOperations}
        />
      )
    )
    for (const name of [/upper Function call/, /shelf Function definition/]) {
      const target = await screen.findByRole('button', { name })
      await act(async () => {
        fireEvent.click(target)
      })
      const highlighted = screen
        .getAllByTestId('feature-tree-operation-item')
        .filter((row) => row.classList.contains('bg-primary/25'))
      expect(highlighted).toHaveLength(1)
      expect(highlighted[0]?.contains(target)).toBe(true)
    }
  } finally {
    cleanupReact()
    execution.dispose()
    await opened.dispose()
  }
})

it('opens Import for the preview destination while Files owns focus', async () => {
  const opened = await openMachineTestView()
  const { owner, behavior } = opened
  try {
    owner.commandSource.deactivate()
    machinePresentation(owner, behavior).importFile('cube.step')
    await vi.waitFor(() =>
      expect(
        owner.commands.actor.getSnapshot().context.selectedCommand?.name
      ).toBe('Import')
    )
  } finally {
    await opened.dispose()
  }
})

it('edits an existing sketch on a private native context and returns to the original local model', async () => {
  const view = await openMachineTestView(
    'local',
    `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`,
    { linked: true }
  )
  await view.owner.dispose()
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const initial = host.owner.peek()!
    const context = await view.native.nativeContextHost.create()
    const sketch = [...initial.model.artifactGraph.values()].find(
      (artifact) => artifact.type === 'sketchBlock'
    )
    assert(sketch)
    initial.actor.send({
      type: 'Edit sketch solve',
      data: { artifactId: sketch.id },
    })
    await vi.waitFor(() =>
      expect(initial.actor.getSnapshot().matches('sketchSolveMode')).toBe(true)
    )
    expect(await view.native.nativeContextHost.create()).not.toBe(context)
    initial.actor.send({ type: 'Exit sketch' })
    await vi.waitFor(() => {
      expect(host.error.peek()).toBeUndefined()
      expect(host.owner.peek()?.actor.getSnapshot().matches('idle')).toBe(true)
      expect(host.owner.peek()).not.toBe(initial)
    })
    expect(await view.native.nativeContextHost.create()).toBe(context)
  } finally {
    await host.dispose()
    await view.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'reports a failed %s Modeling command against the edited source until recovery',
  async (presentation) => {
    const opened = await openMachineTestView(presentation, undefined, {
      linked: presentation === 'local',
    })
    const { owner, native } = opened
    try {
      owner.scene.machineInput.manager.started = true
      const run = async (value: string) => {
        owner.model.updateCodeEditor(
          '@settings(kclVersion = 3.0)\nanswer = ' + value,
          { shouldExecute: false, shouldWriteToDisk: false }
        )
        await owner.model.executeCode()
      }
      await run('missingValue')
      const failure = native.machineFailure.peek()
      expect(owner.model.errors[0]?.msg).toContain('missingValue')
      expect(failure?.error).toBe(owner.model.errors[0])
      assert(failure)
      expect(
        new TextDecoder().decode(
          failure.failedSources.files.get(failure.failedSources.src)
        )
      ).toBe(opened.view.editor.contents.peek())
      const source = opened.view.editor.contents.peek()
      const failed = { ...failure, running: false, stale: true }
      expect(executionDiagnostics(failed, source)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: 'error',
            from: source.indexOf('missingValue'),
          }),
        ])
      )
      await run('42')
      expect(native.machineFailure.peek()).toBeUndefined()
      expect(native.failed.peek()).toBe(false)
    } finally {
      await opened.dispose()
    }
  }
)
