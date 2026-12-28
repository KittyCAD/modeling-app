import { Registry, contribute, slot } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { matchesEditor } from '@src/lib/editors/matching'
import { sceneSourcesFacet } from '@src/lib/viewer/registry/contract'
import viewer from '@src/lib/viewer/registry'
it('makes a file viewable only while a source for its format is installed', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const providers = slot([], Symbol())
  await registry.configure([viewer, providers])
  const available = () => {
    const area = registry
      .get(workspaceAreasFacet)
      .find((a) => a.id === 'viewer')
    if (area?.scope !== 'file') throw new Error('Missing viewer')
    return matchesEditor(area.matches, { src: 'part.step', contents: '' })
  }
  expect(available()).toBe(false)
  const open = vi.fn()
  await registry.replace(providers, [
    contribute(sceneSourcesFacet, () => ({
      id: 'step',
      matches: ({ src }) => src.endsWith('.step'),
      open,
    })),
  ])
  expect(available()).toBe(true)
  await registry.replace(providers, [])
  expect(available()).toBe(false)
  expect(open).not.toHaveBeenCalled()
})
