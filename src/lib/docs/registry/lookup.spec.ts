import { Registry, slot } from 'plankton'
import { expect, it, onTestFinished } from 'vitest'
import { areaLookupsFacet } from '@src/lib/clientCommands/registry/contract'
import docs from '@src/lib/docs/registry'

it('offers documentation search to clients only while Docs is installed', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const features = slot([docs])
  await registry.configure([features])
  const lookup = () =>
    registry
      .get(areaLookupsFacet)
      .find((entry) => entry.command.id === 'docs.search')
  const search = lookup()!
  expect(search.instructions).toContain('docs.search')
  expect(await search.lookup({ query: 'extrude solid' })).toMatchObject({
    result: {
      results: expect.arrayContaining([
        expect.objectContaining({ title: 'Extrude Solid' }),
      ]),
    },
  })
  await registry.replace(features, [])
  expect(lookup()).toBeUndefined()
})
