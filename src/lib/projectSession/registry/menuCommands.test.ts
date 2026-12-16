import { defaultKeymapItem } from '@src/registry/extensions/keymap/defaultKeymap'
import '@src/lib/projectSession/next/testFeature'
import { beforeAll, expect, it } from 'vitest'
import { Registry, provide } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  projectMenuCommands,
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import editorsExtension from '@src/lib/editors/registry'
import {
  commandsFacet,
  commandScopesFacet,
  DEFAULT_COMMAND_SCOPES,
  CODE_EDITOR_FOCUSED_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  keymapFacet,
  createKeymapTree,
  resolveKeymapItems,
  matchKeymapKeystrokes,
} from '@src/registry/contracts/keymap'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
it('contributes session-bound import commands and supports remapping and unbinding their shortcut', async () => {
  const registry = new Registry()
  const projects = createProjectSessionService(testFileOperations)
  await registry.configure([
    editorsExtension,
    projectMenuCommands,
    defaultKeymapItem,
    provide(projectSessionService, projects),
    provide(fileOperationsService, testFileOperations),
    provide(
      projectOperationsService,
      createProjectOperations({
        operations: testFileOperations,
        wasm: () => new Promise(() => {}),
      })
    ),
  ])
  try {
    projects.openProject({
      contents: { name: 'part', path: '/part', children: [] },
      metadata: { title: 'Part', readWriteAccess: true },
    })
    const command = registry
      .get(commandsFacet)
      .find((command) => command.id === PROJECT_IMPORT_COMMAND.id)
    if (!command) throw new Error('Missing import command')
    expect(command.disabled).toBe(false)
    const defaults = createKeymapTree(registry.get(keymapFacet).items)
    const scopeDefinitions = [
      ...DEFAULT_COMMAND_SCOPES,
      ...registry.get(commandScopesFacet),
    ]
    expect(
      matchKeymapKeystrokes(
        defaults,
        [CODE_EDITOR_FOCUSED_COMMAND_SCOPE, ...command.scopes],
        ['mod+shift+s'],
        scopeDefinitions
      )
    ).toMatchObject({
      type: 'full',
      item: { command: PROJECT_ARCHIVE_COMMAND.id },
    })
    const binding = registry
      .get(keymapFacet)
      .items.find((item) => item.command === PROJECT_IMPORT_COMMAND.id)
    if (!binding || !command) throw new Error('Missing import contribution')
    const scopes = [...command.scopes]
    const tree = createKeymapTree(
      resolveKeymapItems([binding], {
        version: 2,
        bindings: [
          {
            command: PROJECT_IMPORT_COMMAND.id,
            when: scopes,
            keystrokes: ['mod+shift+i'],
          },
        ],
      })
    )
    expect(matchKeymapKeystrokes(tree, scopes, ['mod+alt+l'])).toEqual({
      type: 'none',
    })
    expect(matchKeymapKeystrokes(tree, scopes, ['mod+shift+i'])).toMatchObject({
      type: 'full',
      item: { command: PROJECT_IMPORT_COMMAND.id },
    })
    expect(matchKeymapKeystrokes(tree, [], ['mod+shift+i'])).toEqual({
      type: 'none',
    })
    const unbound = createKeymapTree(
      resolveKeymapItems([binding], {
        version: 2,
        bindings: [
          { command: PROJECT_IMPORT_COMMAND.id, when: scopes, keystrokes: [] },
        ],
      })
    )
    expect(matchKeymapKeystrokes(unbound, scopes, ['mod+alt+l'])).toEqual({
      type: 'none',
    })
    projects.openProject({
      contents: { name: 'other', path: '/other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    expect(
      await command.onSubmit({ source: 'local', files: '/ignored.kcl' })
    ).toEqual(new Error('The project is closed.'))
  } finally {
    await registry.dispose()
  }
})
