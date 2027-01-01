import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { loadWasm } from '@src/unitTestUtils'
import { expect, it } from 'vitest'
import { exampleFiles, snapshot } from '@src/lib/kcl/drawings/example'
import { readLayout } from '@src/lib/kcl/drawings/layout'

async function evaluate(main?: string) {
  const files = new Map(exampleFiles)
  if (main) files.set('/main.kcl', main)
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const result = await evaluateVariables(
    snapshot(files),
    loadWasm(),
    {},
    new AbortController().signal
  )
  if (result instanceof Error) {
    return Promise.reject(result)
  }
  return readLayout(result.variables.toolsLayout)
}
it('evaluates sections imported from independent station modules', async () => {
  const layout = await evaluate()
  expect(layout?.views.map((p) => p.letter)).toEqual(Array.from('ABCDEFGH'))
  expect(layout?.views[0].name).toBe('HAMMER STATION 1')
  expect(layout?.fields.title).toBe('TOOLING LAYOUT')
  expect(
    Array.from(exampleFiles.values())
      .join('\n')
      .match(/tool = "[HD]\d-\d{3}-\d{2}"/g)
  ).toHaveLength(52)
  expect(layout?.views[0].cut.curves).toBeNull()
}, 30000)

it('moves view pairs as a unit and anchors the title to its spanning tracks', async () => {
  const main = exampleFiles.get('/main.kcl') ?? ''
  const layout = await evaluate()
  const changed = await evaluate(
    main
      .replace('model = 1', 'model = 2')
      .replace('[242,259,260,232]', '[300,201,260,232]')
      .replace('[892,401,617]', '[892,301,717]')
  )
  expect(layout?.warnings).toEqual(['Waiting for engine projections'])
  expect(changed?.warnings).toEqual(layout?.warnings)
  expect(changed?.views.every((v) => v.scale === 0.5)).toBe(true)
  expect(changed?.cells.some((cell) => cell.value === 'SCALE 1:2')).toBe(true)
  expect(layout?.title).toMatchObject({ x: 1342, y: 1086, w: 617, h: 169 })
  expect(changed?.title?.x).toBeCloseTo(1242)
  expect(changed?.title?.w).toBeCloseTo(717)
  expect(changed?.views[0].y).toBeGreaterThan(layout?.views[0].y ?? 0)
  expect(changed?.views[0].gap).toEqual(layout?.views[0].gap)
  expect(changed?.views[2].y).toEqual(layout?.views[2].y)
  expect(changed?.views[7].gap).toBeLessThan(0)
  expect(
    changed?.cells.some(
      (cell) => cell.caption === 'TITLE' && cell.value === 'TOOLING LAYOUT'
    )
  ).toBe(true)
}, 30000)

it('reports invalid weights and overlapping spans', async () => {
  const main = exampleFiles.get('/main.kcl') ?? ''
  const invalid = await evaluate(
    main
      .replace('[242,259,260,232]', '[0,259,260,232]')
      .replace('cell(rightBank, col = 2', 'cell(rightBank, col = 1')
  )
  expect(invalid?.warnings).toContainEqual(
    expect.stringContaining('positive row')
  )
  expect(invalid?.warnings).toContainEqual(expect.stringContaining('overlap'))
}, 30000)
