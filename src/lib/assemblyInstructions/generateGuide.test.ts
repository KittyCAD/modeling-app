import { computed, signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import {
  generateAssemblyGuide,
  guideProgress,
} from '@src/lib/assemblyInstructions/generateGuide'
import {
  assemblyGuideRequest,
  guideSample,
  projectGuides,
} from '@src/lib/assemblyInstructions/guidePrompt'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'

it('allows a retry as soon as Zookeeper returns and ignores the withdrawn provider’s pending geometry', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const entry = '/engine/engine.kcl'
  const project = {
    path: '/engine',
    executingEditor: signal({ path: entry, code: 'engine' }),
  } as unknown as ZDSProject
  const registry = new Registry()
  const provider = provide(zookeeperQuickPromptService, {
    openFileStatus: () => 'ready',
    requestFromOpenFile: vi.fn(),
    openWithPrompt: vi.fn(),
    attach: vi.fn(),
  })
  const authoring = {
    session: signal({ project: signal(project) } as ProjectSessionService),
    operations: signal(testFileOperations),
    zookeeper: computed(() => registry.optional(zookeeperQuickPromptService)),
    lifetime: new AbortController().signal,
  }
  const stale = Promise.withResolvers<Error>()
  const geometry = vi
    .fn<PageEngine['geometry']>()
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(new Error('Current geometry error'))
  const generate = () =>
    generateAssemblyGuide(authoring, project, [], { geometry }, entry)
  try {
    await registry.configure([provider])
    const pending = generate()
    expect(guideProgress(project).value.phase).toBe('reading')
    await registry.configure([])
    expect(geometry.mock.calls[0][0].signal.aborted).toBe(true)
    expect(guideProgress(project).value.phase).toBe('idle')
    await registry.configure([provider])
    await generate()
    stale.resolve(new Error('Old geometry error'))
    await pending
    expect(guideProgress(project).value.error).toBe('Current geometry error')
  } finally {
    await registry.dispose()
  }
})

it('keeps the original and numbered guides and skips unfinished folders', () => {
  const file = (name: string, path: string) => ({ name, path, children: null })
  const original = file('guide.md', '/model/instructions/guide.md')
  const second = file('guide.md', '/model/instructions/guide-2/guide.md')
  const instructions = {
    name: 'instructions',
    path: '/model/instructions',
    children: [
      original,
      {
        name: 'guide-2',
        path: '/model/instructions/guide-2',
        children: [second],
      },
      { name: 'guide-3', path: '/model/instructions/guide-3', children: [] },
    ],
  }
  expect(projectGuides([instructions])).toEqual({
    guides: [
      { number: 2, path: second.path },
      { number: 1, path: original.path },
    ],
    next: 4,
  })
  expect(projectGuides([])).toEqual({ guides: [], next: 1 })
})

it('uses the sample for blank details and keeps nested assembly links relative to the new guide', async () => {
  const request = assemblyGuideRequest('models/left arm.kcl', [], {
    number: 2,
    details: '  \n ',
  })
  expect(request.prompt).toContain(guideSample)
  const brief = await request.attachments[0].text()
  expect(brief).toContain('[Assembly](<../../models/left%20arm.kcl>)')
  expect(brief).toContain('instructions/guide-2/steps/')
  expect(brief).not.toContain('instructions/steps/')
})
