import { signal } from '@preact/signals-core'
import { contribute, provide, Registry } from 'plankton'
import { expect, it } from 'vitest'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import { createCloudProjectStorageProvider } from '@src/lib/cloudProjects/storage'
import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { stepConversion } from '@src/lib/stepConversion/registry/contributions'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/next/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'

it('offers STEP conversion only while the open cloud project is writable', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const scheduler = createFileOperationsScheduler(fs)
  const projects = createProjectSessionService(scheduler.operations)
  const offline = signal(false)
  const root = fs.resolve('/projects')
  await using registry = new Registry()
  try {
    const registryItems = [
      provide(cloudStorageService, {
        root,
        idFor: () => 'demo',
        saves: signal(new Map()),
        isReadOnlyProject: () => false,
      } as unknown as CloudStorageService),
      provide(projectSessionService, projects),
      provide(zookeeperQuickPromptService, { forProject: () => undefined }),
      stepConversion,
    ]
    await registry.configure(registryItems)
    // Use the protected service that the web app passes to the storage provider.
    const provider = createCloudProjectStorageProvider(
      registry.required(cloudStorageService),
      fs,
      offline
    )
    await registry.configure([
      ...registryItems,
      contribute(projectStorageProvidersFacet, () => provider),
    ])
    const available = () =>
      registry
        .get(commandsFacet)
        .some((command) => command.name === CONVERT_TO_KCL_LABEL)
    expect(available()).toBe(false)
    projects.openProject({
      contents: { name: 'demo', path: fs.join(root, 'demo'), children: [] },
      metadata: { title: 'demo', readWriteAccess: true },
      storage: { type: 'cloud', projectId: 'demo' },
    })
    expect(available()).toBe(true)
    offline.value = true
    expect(available()).toBe(false)
    offline.value = false
    expect(available()).toBe(true)
    projects.closeProject()
    expect(available()).toBe(false)
  } finally {
    projects.closeProject()
    await scheduler.dispose()
  }
})
