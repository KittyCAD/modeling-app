import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { loadWasm } from '@src/unitTestUtils'
import { expect, it } from 'vitest'
import { exampleFiles, snapshot } from './example'
import { readLayout } from './layout'

it('evaluates sections imported from independent station modules', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const result = await evaluateVariables(
    snapshot(exampleFiles),
    loadWasm(),
    {},
    new AbortController().signal
  )
  if (result instanceof Error) {
    throw result
  }
  const layout = readLayout(result.variables.toolsLayout)
  expect(layout?.views.map((p) => p.letter)).toEqual(Array.from('ABCDEFGH'))
  expect(layout?.views[0].name).toBe('GUIDE 1')
  expect(layout?.fields.title).toBe('TOOLING LAYOUT')
  expect(layout?.views[0].cut.curves).toBeNull()
}, 30000)
