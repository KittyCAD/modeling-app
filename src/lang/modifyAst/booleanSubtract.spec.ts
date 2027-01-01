import { addSubtract } from '@src/lang/modifyAst/boolean'
import { assertParse, recast } from '@src/lang/wasm'
import {
  createSelectionFromArtifacts,
  enginelessExecutor,
} from '@src/lib/testHelpers'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { expect, it } from 'vitest'

it.each([
  ['extrude(capEnd, length = 8mm)', true],
  ['extrude(capEnd, length = 8mm, method = NEW)', false],
  ['extrude(capEnd, length = 8mm) |> clone()', false],
] as const)(
  'checks whether %s reuses the target body in Subtract',
  async (expression, sameBody) => {
    const { wasmInstance, rustContext } = await buildModelingMachineInput()
    const ast = assertParse(
      `@settings(kclVersion = 3.0)

profile = sketch(on = XY) {
  ring = circle(center = [var 0mm, var 0mm], start = [var 5mm, var 0mm])
}
base = extrude(region(segments = [profile.ring]), length = 6mm, tagEnd = $capEnd)
tool = ${expression}
appearance(tool, color = "#aa33aa")`,
      wasmInstance
    )
    const { artifactGraph } = await enginelessExecutor(ast, rustContext)
    const [base, tool] = [...artifactGraph.values()].filter(
      (a) => a.type === 'sweep'
    )
    if (!tool.pathId) throw new Error('Expected a cap extrusion')

    // Mock execution omits the cap linking the two sweeps.
    artifactGraph.set(tool.pathId, {
      type: 'cap',
      id: tool.pathId,
      subType: 'end',
      sweepId: base.id,
      edgeCutEdgeIds: [],
      pathIds: [],
      faceCodeRef: base.codeRef,
      cmdId: 'cap-command',
    })

    const result = addSubtract({
      ast,
      artifactGraph,
      wasmInstance,
      solids: createSelectionFromArtifacts([base], artifactGraph),
      tools: createSelectionFromArtifacts([tool], artifactGraph),
    })
    if (sameBody) {
      expect(result).toEqual(
        new Error(
          'The same body cannot be used more than once in a Boolean operation. Please check your selections.'
        )
      )
    } else {
      if (result instanceof Error) throw result
      expect(recast(result.modifiedAst, wasmInstance)).toContain(
        'subtract(base, tools = tool)'
      )
    }
  }
)
