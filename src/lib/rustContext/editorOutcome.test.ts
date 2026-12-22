import type { Artifact } from '@rust/kcl-lib/bindings/Artifact'
import type { ExecOutcome } from '@rust/kcl-lib/bindings/ExecOutcome'
import type { NodePath } from '@rust/kcl-lib/bindings/NodePath'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { collectEditorOutcome } from '@src/lib/rustContext/editorOutcome'
import { describe, expect, it } from 'vitest'

function outcome(): ExecOutcome {
  return {
    variables: { parts: { type: 'HomArray', value: [] } },
    operations: { map: { 0: [{ type: 'GroupEnd' }] } },
    artifactGraph: { map: {}, itemCount: 7 },
    namedViews: null,
    refactorMetadata: [],
    issues: [],
    filenames: {},
    engineSceneGeneration: 3,
    defaultPlanes: null,
  }
}

describe('collectEditorOutcome', () => {
  it('keeps unbatched results and restores ordered chunks with independent paths', async () => {
    const path: NodePath = { steps: [{ type: 'CallArg', index: 2 }] }
    const instance = (): Operation => ({
      type: 'ModuleInstance',
      moduleId: 4,
      name: 'part',
      sourceRange: [1, 2, 0],
      nodePath: { steps: [] },
    })
    const plane: Artifact = {
      type: 'plane',
      id: 'a',
      pathIds: [],
      codeRef: { range: [1, 2, 0], nodePath: { steps: [] }, pathToNode: [] },
    }
    const result = await collectEditorOutcome(async (receive) => {
      await receive(['array', 'parts', [{ type: 'Bool', value: true }]])
      await receive(['array', 'parts', [{ type: 'Bool', value: false }]])
      await receive(['operations', 4, [instance(), instance()], [0, 0], [path]])
      await receive(['operations', 4, [{ type: 'GroupEnd' }], [null], []])
      await receive(['artifacts', [['a', plane, 0]], [path]])
      return outcome()
    })

    expect(result.variables.parts).toEqual({
      type: 'HomArray',
      value: [
        { type: 'Bool', value: true },
        { type: 'Bool', value: false },
      ],
    })
    expect(result.operations.map[0]).toEqual([{ type: 'GroupEnd' }])
    const first = { ...instance(), nodePath: path }
    expect(result.operations.map[4]).toEqual([
      first,
      first,
      { type: 'GroupEnd' },
    ])
    expect(result.artifactGraph.itemCount).toBe(7)
    expect(result.artifactGraph.map.a).toBe(plane)
    expect(plane.codeRef.nodePath).toEqual(path)
    const [a, b] = result.operations.map[4]
    if (!('nodePath' in a && 'nodePath' in b)) {
      return expect.fail('missing path')
    }
    expect(a.nodePath.steps[0]).not.toBe(b.nodePath.steps[0])
    expect(a.nodePath.steps).not.toBe(plane.codeRef.nodePath.steps)
  })

  it('discards partial batches on failure', async () => {
    const error = new Error('cancelled')
    await expect(
      collectEditorOutcome(async (receive) => {
        await receive(['array', 'parts', [{ type: 'Bool', value: true }]])
        throw error
      })
    ).rejects.toBe(error)
    expect(await collectEditorOutcome(async () => outcome())).toEqual(outcome())
  })
})
