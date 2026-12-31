import { runCommand } from '@src/lib/commands/operation'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import {
  createSelectionFromArtifacts,
  getKclCommandValue,
} from '@src/lib/testHelpers'
import { assert, expect, it, vi } from 'vitest'

const source = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle1 = circle(center = [0, 0], start = [10, 0])
}
region001 = region(segments = [profile.circle1])`

it.each([
  'apply',
  'editable Home preview',
  'read-only Home preview',
  'passive preview',
  'clear selection',
  'replace before submission',
  'replace model',
  'replace model while restoring highlights',
] as const)(
  'guards the Extrude edit against the initiating execution (%s)',
  async (change) => {
    const view = await openMachineTestView('streamed', source)
    try {
      if (
        change === 'editable Home preview' ||
        change === 'read-only Home preview'
      ) {
        view.view.config.value = { preview: true, toolbar: 'collapsible' }
        view.view.preview.value = true
      }
      const command = view.owner.commandDefinitions
        .peek()
        .find((item) => item.name === 'Extrude')
      assert(command)
      const graph = view.native.state.peek().artifactGraph
      const region = [...graph.values()].findLast(
        (item) => item.type === 'path'
      )
      assert(region)
      const length = await getKclCommandValue(
        '7',
        await view.behavior.wasm,
        view.owner.model.rustContext
      )
      const run = vi.spyOn(view.behavior.tools, 'runWithReceipt')
      if (change === 'replace before submission') {
        view.scene.selection.setModel({
          sceneId: Symbol(),
          executionId: Symbol(),
        })
      }
      if (change === 'clear selection') {
        view.owner.actor.send({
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
        expect(view.view.context.selection.items.peek()).toHaveLength(1)
      }
      const highlights = Promise.withResolvers<undefined>()
      const restore = vi.spyOn(view.scene.selection, 'finishPendingHighlights')
      if (change === 'replace model while restoring highlights') {
        restore.mockReturnValueOnce(highlights.promise)
      }
      if (change === 'passive preview') view.view.preview.value = true
      if (change === 'read-only Home preview')
        view.view.editor.readOnly.value = true
      const result = runCommand(command, {
        sketches: createSelectionFromArtifacts([region], graph),
        length,
      })
      if (change === 'passive preview' || change === 'read-only Home preview') {
        expect(await result).toBeInstanceOf(Error)
        expect(view.view.editor.contents.peek()).toBe(source)
        expect(view.view.context.render).not.toHaveBeenCalled()
        return
      }
      if (change === 'replace before submission') {
        expect(await result).toBeInstanceOf(Error)
        expect(run).not.toHaveBeenCalled()
        expect(view.view.editor.contents.peek()).toBe(source)
        return
      }
      if (change === 'clear selection') {
        // Closing the dialog releases the live selection while Extrude is planning.
        view.view.context.selection.clear()
        expect(view.view.context.selection.items.peek()).toHaveLength(0)
      }
      if (change === 'replace model while restoring highlights') {
        await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce())
        expect(view.view.editor.contents.peek()).toBe(source)
      }
      if (
        change === 'replace model' ||
        change === 'replace model while restoring highlights'
      ) {
        view.scene.selection.setModel({
          sceneId: Symbol(),
          executionId: Symbol(),
        })
        highlights.resolve(undefined)
        expect(await result).toBeInstanceOf(Error)
        expect(view.view.editor.contents.peek()).toBe(source)
        expect(view.view.context.render).not.toHaveBeenCalled()
        return
      }
      expect(await result).toMatchObject({
        kind: 'modeling-edit',
        command: 'Extrude',
        commit: 'changed',
        scene: 'succeeded',
      })
      expect(view.view.editor.contents.peek()).toContain(
        'extrude(region001, length = 7)'
      )
      expect(view.view.context.render).toHaveBeenCalledOnce()
      expect(view.view.editor.undo()).toBe(true)
      expect(view.view.editor.contents.peek()).toBe(source)
      expect(view.view.editor.redo()).toBe(true)
      expect(view.view.editor.contents.peek()).toContain(
        'extrude(region001, length = 7)'
      )
    } finally {
      await view.dispose()
    }
  }
)

it.each(['Fillet', 'Chamfer'])(
  'rejects a raw sketch segment before applying %s',
  async (name) => {
    const view = await openMachineTestView('streamed', source)
    try {
      const command = view.owner.commandDefinitions
        .peek()
        .find((item) => item.name === name)
      assert(command)
      const graph = view.native.state.peek().artifactGraph
      const segment = [...graph.values()].find(
        (item) => item.type === 'segment'
      )
      assert(segment)
      const size = await getKclCommandValue(
        '1',
        await view.behavior.wasm,
        view.owner.model.rustContext
      )
      const run = vi.spyOn(view.behavior.tools, 'runWithReceipt')
      const result = runCommand(command, {
        selection: {
          graphSelections: [{ artifact: segment, codeRef: segment.codeRef }],
          otherSelections: [],
        },
        [name === 'Fillet' ? 'radius' : 'length']: size,
      })
      expect(run).toHaveBeenCalledOnce()
      expect(await result).toEqual(
        new Error('Sketch segments cannot be used as solid-edge selections.')
      )
      expect(view.view.editor.contents.peek()).toBe(source)
      expect(view.view.context.render).not.toHaveBeenCalled()
    } finally {
      await view.dispose()
    }
  }
)

it('keeps a command pending until the scene confirms the edit', async () => {
  const view = await openMachineTestView('streamed', source)
  try {
    const command = view.owner.commandDefinitions
      .peek()
      .find((item) => item.name === 'Extrude')
    assert(command)
    const graph = view.native.state.peek().artifactGraph
    const region = [...graph.values()].findLast((item) => item.type === 'path')
    assert(region)
    const length = await getKclCommandValue(
      '7',
      await view.behavior.wasm,
      view.owner.model.rustContext
    )
    const native = Promise.withResolvers<Error | undefined>()
    view.behavior.awaitNativeExecution.mockReturnValueOnce(native.promise)
    const result = runCommand(command, {
      sketches: createSelectionFromArtifacts([region], graph),
      length,
    })
    await vi.waitFor(() =>
      expect(view.behavior.awaitNativeExecution).toHaveBeenCalledOnce()
    )
    expect(view.view.editor.contents.peek()).toContain(
      'extrude(region001, length = 7)'
    )
    native.resolve(new Error('Scene failed to render'))
    const outcome = await result
    assert(outcome instanceof Error)
    expect(outcome.message).toContain(
      'The KCL edit was saved, but the model did not finish updating: Scene failed to render.'
    )
    expect(view.view.editor.undo()).toBe(true)
    expect(view.view.editor.contents.peek()).toBe(source)
  } finally {
    await view.dispose()
  }
})
