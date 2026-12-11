import { insertRegionVariablesAndOffsetPathToNode } from '@src/lang/modifyAst'
import { addExtrude } from '@src/lang/modifyAst/sweeps'
import {
  assertParse,
  type KclValueView,
  recast,
  type VariableMap,
} from '@src/lang/wasm'
import { enginelessExecutor, getKclCommandValue } from '@src/lib/testHelpers'
import { isErr } from '@src/lib/trap'
import { isRecord } from '@src/lib/utils'
import type { EngineRegionSelection } from '@src/machines/modelingSharedTypes'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const source = `@settings(kclVersion = 3.0)
profile = sketch(on = YZ) {
  line1 = line(start = [32mm, 6mm], end = [40mm, 6mm])
  line2 = line(start = [40mm, 6mm], end = [40mm, 14mm])
  guide = circle(start = [18mm, 0mm], center = [0mm, 0mm], construction = true)
  instances1 = pattern([line2, line1], guide = guide, count = 3)
  alias = instances1
  nested = [[
    line(start = [70mm, 0mm], end = [75mm, 0mm]),
    line(start = [75mm, 0mm], end = [75mm, 5mm])
  ]]
  nestedAlias = nested
}
other = sketch(on = XY) {
  foreign = line(start = [0mm, 0mm], end = [5mm, 0mm])
}
`

function member(value: KclValueView | undefined, key: string | number) {
  if (typeof key === 'string' && value?.type === 'Object') {
    return value.value[key]
  }
  if (
    typeof key === 'number' &&
    (value?.type === 'HomArray' || value?.type === 'Tuple')
  ) {
    return value.value[key]
  }
  throw new Error(`Missing runtime member ${key}`)
}

function segmentId(value: KclValueView | undefined): string {
  if (value?.type !== 'Segment' || !isRecord(value.value)) {
    throw new Error('Expected a runtime segment')
  }
  const repr = value.value.repr
  const solved = isRecord(repr) && repr.Solved
  const segment = isRecord(solved) && solved.segment
  if (!isRecord(segment) || typeof segment.id !== 'string') {
    throw new Error('Expected a solved segment engine ID')
  }
  return segment.id
}

describe('region references to generated sketch segments', () => {
  let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>
  let execution: Awaited<ReturnType<typeof enginelessExecutor>>
  let sketchId: string

  beforeAll(async () => {
    world = await buildTheWorldAndNoEngineConnection()
    execution = await enginelessExecutor(
      assertParse(source, world.instance),
      world.rustContext
    )
    const first = execution.artifactGraph.get(id('line1'))
    if (first?.type !== 'segment') {
      throw new Error('Missing source artifact')
    }
    const path = execution.artifactGraph.get(first.pathId)
    if (path?.type !== 'path' || !path.sketchBlockId) {
      throw new Error('Missing sketch block artifact')
    }
    sketchId = path.sketchBlockId
  })

  afterAll(() => {
    world.commandBarActor.stop()
    world.settingsActor.stop()
    world.engineCommandManager.tearDown({
      route: 'user-requested',
      initiatedBy: 'client',
    })
  })

  function id(...path: (string | number)[]) {
    return segmentId(
      path.reduce<KclValueView | undefined>(member, execution.variables.profile)
    )
  }

  function selection(
    segment: string,
    intersectionSegment = segment
  ): EngineRegionSelection {
    return {
      type: 'engineRegion',
      id: 'selected-region',
      sketchId,
      resolvableIntersectionInfo: {
        segment,
        intersection_segment: intersectionSegment,
        intersection_count: 1,
        intersection_index: 0,
        curve_clockwise: false,
      },
    }
  }

  function insert(
    segment: string,
    intersectionSegment = segment,
    variables: VariableMap = execution.variables
  ) {
    const modifiedAst = assertParse(source, world.instance)
    const input = {
      engineRegions: [selection(segment, intersectionSegment)],
      modifiedAst,
      artifactGraph: execution.artifactGraph,
      wasmInstance: world.instance,
      variables,
    }
    const result = insertRegionVariablesAndOffsetPathToNode(input)
    if (isErr(result)) {
      return result
    }
    const code = recast(modifiedAst, world.instance)
    return isErr(code) ? code : code.replace(/\s+/g, '')
  }

  it('keeps distinct engine boundaries from one Pattern call as indexed references', () => {
    const first = id('instances1', 1, 1)
    const second = id('instances1', 1, 0)
    expect(first).not.toBe(second)
    const firstArtifact = execution.artifactGraph.get(first)
    const secondArtifact = execution.artifactGraph.get(second)
    if (
      firstArtifact?.type !== 'segment' ||
      secondArtifact?.type !== 'segment'
    ) {
      throw new Error('Missing generated segment artifacts')
    }
    expect(firstArtifact.codeRef).toEqual(secondArtifact.codeRef)

    const result = insert(first, second)
    expect(result).not.toBeInstanceOf(Error)
    expect(result).toContain(
      'region(segments=[profile.instances1[1][1],profile.instances1[1][0]])'
    )
    expect(result).not.toContain('profile.alias[')
  })

  it('prefers named original constructors over instance-zero aliases', () => {
    expect(id('instances1', 0, 1)).toBe(id('line1'))
    expect(id('instances1', 0, 0)).toBe(id('line2'))
    expect(insert(id('instances1', 0, 1), id('instances1', 0, 0))).toContain(
      'region(segments=[profile.line1,profile.line2])'
    )
  })

  it('passes generated boundary references through the Extrude codemod', async () => {
    const result = addExtrude({
      ast: assertParse(source, world.instance),
      artifactGraph: execution.artifactGraph,
      variables: execution.variables,
      wasmInstance: world.instance,
      sketches: {
        graphSelections: [],
        otherSelections: [
          selection(id('instances1', 1, 1), id('instances1', 1, 0)),
        ],
      },
      length: await getKclCommandValue('10', world.instance, world.rustContext),
    })
    if (isErr(result)) {
      throw result
    }
    const code = recast(result.modifiedAst, world.instance)
    if (isErr(code)) {
      throw code
    }
    const compactCode = code.replace(/\s+/g, '')
    expect(compactCode).toContain(
      'region(segments=[profile.instances1[1][1],profile.instances1[1][0]])'
    )
    expect(compactCode).toContain('extrude001=extrude(region001,length=10)')
  })

  it('resolves inline nested constructors through their own array binding', () => {
    const result = insert(id('nested', 0, 1), id('nested', 0, 0))
    expect(result).not.toBeInstanceOf(Error)
    expect(result).toContain(
      'region(segments=[profile.nested[0][1],profile.nested[0][0]])'
    )
    expect(result).not.toContain('profile.nestedAlias[')
  })

  it('rejects a boundary belonging to another sketch', () => {
    const foreign = segmentId(member(execution.variables.other, 'foreign'))
    expect(insert(foreign)).toEqual(
      new Error('Region segment is not part of the selected sketch')
    )
  })

  it('verifies the runtime UUID before using a direct constructor name', () => {
    const variables = structuredClone(execution.variables)
    const profile = variables.profile
    if (profile?.type !== 'Object') {
      throw new Error('Missing runtime sketch')
    }
    profile.value.line1 = profile.value.line2
    expect(insert(id('line1'), id('line1'), variables)).toBeInstanceOf(Error)
  })

  it('does not infer a generated reference from matching coordinates', () => {
    const first = id('instances1', 1, 1)
    const variables = structuredClone(execution.variables)
    function replaceIds(value: KclValueView) {
      if (value.type === 'Segment') {
        if (segmentId(value) !== first || !isRecord(value.value)) {
          return
        }
        const repr = value.value.repr
        const solved = isRecord(repr) && repr.Solved
        const segment = isRecord(solved) && solved.segment
        if (isRecord(segment)) {
          segment.id = '00000000-0000-0000-0000-000000000001'
        }
      } else if (value.type === 'Object') {
        Object.values(value.value).forEach(replaceIds)
      } else if (value.type === 'HomArray' || value.type === 'Tuple') {
        value.value.forEach(replaceIds)
      }
    }
    Object.values(variables).forEach((value) => {
      if (value) {
        replaceIds(value)
      }
    })
    expect(insert(first, first, variables)).toBeInstanceOf(Error)
  })
})
