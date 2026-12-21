import { runCommand } from '@src/lib/commands/operation'
import { defaultKeymapItem } from '@src/registry/extensions/keymap/defaultKeymap'
import { beforeAll, expect, it } from 'vitest'
import { Registry, provide } from 'plankton'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createArrangement } from '@src/lib/workspaces/layout'
import {
  saveExtension,
  RENAME_EDITOR_COMMAND,
  SAVE_EDITOR_COMMAND,
} from '@src/lib/save/registry'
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
      await runCommand(command, { source: 'local', files: '/ignored.kcl' })
    ).toEqual(new Error('The project is closed.'))
  } finally {
    await registry.dispose()
  }
})

it('does not let a Home preview import, rename or manually save files in a writable project', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const projects = createProjectSessionService(testFileOperations)
  await registry.configure([
    editorsExtension,
    workspaces,
    projectMenuCommands,
    saveExtension,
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
  const opening = projects.openProject({
    contents: { name: 'part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const tabs = registry.required(workspaceTabsService)
  tabs.visitProject(
    {
      scope: 'file',
      file: { project: { kind: 'local', path: '/part' }, path: 'main.kcl' },
    },
    opening,
    projects.retain,
    'home.preview'
  )
  const tabId = tabs.activeId.peek()
  if (!tabId) throw new Error('Missing preview Tab')
  const preview = presets.find(
    (item) => item.workspace.id === 'home.preview'
  )?.workspace
  if (!preview) throw new Error('Missing Home preview')
  const command = (id: string) => {
    const item = registry.get(commandsFacet).find((c) => c.id === id)
    if (!item) throw new Error('Missing command ' + id)
    return item
  }
  const add = command(PROJECT_IMPORT_COMMAND.id)
  expect(add.disabled).toBe(false)
  const arrangement = createArrangement(preview)
  const disconnect = tabs.connectSelection(() => ({
    tabId,
    arrangement,
    workspace: preview,
    options: [preview],
    select: () => {},
  }))
  for (const id of [
    PROJECT_IMPORT_COMMAND.id,
    RENAME_EDITOR_COMMAND.id,
    SAVE_EDITOR_COMMAND.id,
  ]) {
    expect(command(id).disabled).toBe(true)
  }
  expect(await runCommand(add, {})).toEqual(new Error('Project is read-only'))
  disconnect()
  expect(command(PROJECT_IMPORT_COMMAND.id).disabled).toBe(false)
})
