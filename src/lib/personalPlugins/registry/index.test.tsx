import { runCommand } from '@src/lib/commands/operation'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { vi, afterEach, beforeAll, describe, expect, it } from 'vitest'
vi.mock('react-hot-toast', () => ({ default: vi.fn(), toast: vi.fn() }))
import toast from 'react-hot-toast'
import helloSource from '@src/lib/personalPlugins/examples/hello.zds.ts?raw'
import lineCountSource from '@src/lib/personalPlugins/examples/line-count.zds.ts?raw'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { batch } from '@preact/signals-core'
import { EditorArea } from '@src/lib/editors/EditorArea'
import { undo } from '@codemirror/commands'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorsService,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { InstalledPluginsSection } from '@src/lib/personalPlugins/InstalledPlugins'
import { pluginStorageFixture } from '@src/lib/personalPlugins/testSupport'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { commandsFacet } from '@src/registry/contracts/commands'
import { parsePluginManifest } from '@src/lib/personalPlugins/source'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'

const hello = `import type { Activate } from '@zoo/zds-plugin'
const activate: Activate = zds => zds.contribute('command', { id: 'hello', title: 'Say hello', run: () => zds.ui.notify('Hello!') })
export default {
  metadata: {
    id: "hello",
    name: "Hello",
    version: "3.2.1",
    description: "Build your first local command.",
    apiVersion: 1,
    permissions: ["ui.notify"],
  },
  activate: activate,
}`

describe('Plugin Builder', () => {
  let registry: Registry | undefined
  let projectPath: string | undefined
  beforeAll(async () => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  })
  afterEach(async () => {
    cleanup()
    await registry?.dispose()
    if (projectPath) {
      await rm(projectPath, { recursive: true, force: true })
      projectPath = undefined
    }
    vi.clearAllMocks()
  })

  it('opens Plugin Builder after an unnamed buffer gets a plugin filename', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      createPersonalPluginsExtension(pluginStorageFixture().storage),
    ])
    const editors = registry.required(editorsService)
    const plugin = requireSuccess(editors.createEditor(helloSource))
    const view = requireSuccess(editors.createAreaGroup(plugin))

    batch(() => {
      requireSuccess(editors.setSource(plugin.id, '/project/hello.zds.ts'))
    })
    render(<EditorArea editors={editors} instance={view} />)

    expect(await screen.findByRole('region', { name: 'Preview' })).toBeVisible()
  })

  it('runs a document executor with the view snapshot and applies an undoable edit', async () => {
    registry = new Registry()
    const projects = createProjectSessionService(testFileOperations)
    projectPath = await mkdtemp(resolve(tmpdir(), 'zds-plugin-document-'))
    await registry.configure([
      editorsExtension,
      executorsExtension,
      provide(projectSessionService, projects),
      provide(fileOperationsService, testFileOperations),
      createPersonalPluginsExtension(pluginStorageFixture().storage),
    ])
    projects.openProject({
      contents: { name: 'plugins', path: projectPath, children: [] },
      metadata: { title: 'Plugins', readWriteAccess: true },
    })
    const editors = registry.required(editorsService)
    const plugin = requireSuccess(
      editors.openEditor(
        resolve(projectPath, 'line-count.zds.ts'),
        lineCountSource
      )
    )
    const builder = requireSuccess(
      editors.createAreaGroup(plugin, 'personalPlugins.builder')
    )
    render(<EditorArea editors={editors} instance={builder} />)
    const approval = await screen.findByRole('checkbox', {
      name: 'Approve the requested plugin permissions',
    })
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeDisabled()
    fireEvent.click(approval)
    fireEvent.click(screen.getByRole('button', { name: 'Start preview' }))
    const mode = await vi.waitFor(() => {
      const view = registry
        ?.get(workspaceAreasFacet)
        .find(({ label }) => label === 'Line count')
      if (!view) throw new Error('Expected the Line count editor view')
      return view
    })
    const document = requireSuccess(
      editors.openEditor(resolve(projectPath, 'first.md'), '# First')
    )
    const other = requireSuccess(
      editors.openEditor(resolve(projectPath, 'other.md'), '# Other')
    )
    const modeView = requireSuccess(editors.createAreaGroup(document, mode.id))
    const capability = registry
      .get(executorCapabilityFacet)
      .find(({ id }) => id.endsWith('.executor.count'))
    if (!capability) throw new Error('Expected the line-count executor')
    const lease = requireSuccess(
      registry.required(executorsService).acquireExecutor(other)
    )
    try {
      await lease.executor.run(capability)
      expect(lease.executor.result(capability).value.error?.message).toMatch(
        /authorized document view/
      )
    } finally {
      lease.release()
    }

    cleanup()
    render(<EditorArea editors={editors} instance={modeView} />)
    expect(await screen.findByRole('heading', { name: '1 line' })).toBeVisible()
    act(() => document.dispatch({ changes: { from: 7, insert: '\nUnsaved' } }))
    expect(
      await screen.findByRole('heading', { name: '2 lines' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Append blank line' }))
    expect(document.contents.value).toBe('# First\nUnsaved\n')
    expect(other.contents.value).toBe('# Other')
    act(() => {
      undo({
        state: document.state,
        dispatch: (transaction) => document.dispatch(transaction),
      })
    })
    expect(document.contents.value).toBe('# First\nUnsaved')
  })

  it('starts only after approval, reloads an edited buffer, and withdraws commands when the document closes', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      createPersonalPluginsExtension(pluginStorageFixture().storage),
    ])
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/plugins/hello.zds.ts', hello)
    )
    const instance = requireSuccess(
      editors.createAreaGroup(editor, 'personalPlugins.builder')
    )
    const binding = editors.areaState(instance).value.binding
    if (binding.type !== 'ready') throw new Error('Expected Plugin Builder')
    const Component = binding.Component
    render(<Component editor={editor} instance={instance} active />)
    const commands = () =>
      registry!
        .get(commandsFacet)
        .filter((command) => command.groupId.startsWith('personal.'))
    await screen.findByText('Hello')
    const start = await screen.findByRole('button', { name: 'Allow & preview' })
    expect(start).toHaveAccessibleDescription(
      'Requests access to show notifications'
    )
    expect(commands()).toHaveLength(0)
    fireEvent.click(start)
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    const second = requireSuccess(
      editors.createAreaGroup(editor, 'personalPlugins.builder')
    )
    const pane = render(<Component editor={editor} instance={second} active />)
    const other = within(pane.container)
    expect(await other.findByText('Can show notifications')).toBeVisible()
    expect(other.queryByText('Allow & preview')).not.toBeInTheDocument()
    fireEvent.click(await other.findByRole('button', { name: 'Run Say hello' }))
    pane.unmount()

    await vi.waitFor(() => expect(toast).toHaveBeenCalled())
    expect(toast).toHaveBeenLastCalledWith('Hello!')
    const previous = commands()[0]
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello.replace('Hello!', 'Edited!'),
      },
    })
    await vi.waitFor(() => expect(commands()[0]).not.toBe(previous))
    await runCommand(commands()[0])
    expect(toast).toHaveBeenLastCalledWith('Edited!')
    const edited = commands()[0]
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello.replace(
          "() => zds.ui.notify('Hello!')",
          '{ callback: 0 }, other: () => zds.ui.notify("Wrong handler")'
        ),
      },
    })
    await screen.findByText('The command’s run property must be a function.')
    expect(commands()[0]).toBe(edited)
    await runCommand(commands()[0])
    expect(toast).toHaveBeenLastCalledWith('Edited!')

    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello.replace('id: "hello"', 'id: "replacement"'),
      },
    })
    await screen.findByText('replacement')
    expect(
      await screen.findByRole('button', { name: 'Allow & preview' })
    ).toBeEnabled()
    await screen.findByText(/Plugin ID changed/)
    expect(commands()[0]).toBe(edited)

    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello + '\nexport default (',
      },
    })
    await screen.findByRole('alert')
    expect(commands()[0]).toBe(edited)
    cleanup()
    editors.closeEditor(editor.id)
    await vi.waitFor(() => expect(commands()).toHaveLength(0))
  })

  it('edits the profile in place and reports access observed in each preview command', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      createPersonalPluginsExtension(pluginStorageFixture().storage),
    ])
    const editors = registry.required(editorsService)
    const source = helloSource
      .replace("permissions: ['ui.notify']", 'permissions: []')
      .replace(
        'const activate: Activate = (zds) => {',
        `const activate: Activate = (zds) => {
  zds.contribute('command', { id: 'quiet', title: 'Quiet command', run: () => {} })`
      )
    const editor = requireSuccess(
      editors.openEditor('/plugins/hello.zds.ts', source)
    )
    const instance = requireSuccess(
      editors.createAreaGroup(editor, 'personalPlugins.builder')
    )
    const binding = editors.areaState(instance).value.binding
    if (binding.type !== 'ready') throw new Error('Expected Plugin Builder')
    const Component = binding.Component
    render(<Component editor={editor} instance={instance} active />)

    const header = within(
      screen.getByRole('heading', { name: 'Hello plugin' }).closest('header')!
    )
    fireEvent.click(header.getByText('Edit profile'))
    const profile = within(header.getByRole('form', { name: 'Plugin profile' }))
    fireEvent.change(profile.getByLabelText('Plugin name'), {
      target: { value: 'Hello workshop' },
    })
    fireEvent.change(profile.getByLabelText('Release version (optional)'), {
      target: { value: '1.2.3' },
    })
    fireEvent.click(profile.getByRole('button', { name: 'Save profile' }))
    expect(
      requireSuccess(parsePluginManifest(editor.contents.value)).version
    ).toBe('1.2.3')
    expect(
      header.getByRole('heading', { name: 'Hello workshop' })
    ).toBeVisible()
    fireEvent.click(
      screen.getByLabelText('Request permission: Show notifications')
    )
    expect(
      requireSuccess(parsePluginManifest(editor.contents.value)).permissions
        .permissions
    ).toEqual(['ui.notify'])

    const summary = within(
      screen.getByRole('region', { name: 'Contributions' })
    )
    expect(summary.queryByText('Greeting')).not.toBeInTheDocument()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Allow & preview' })
    )
    await summary.findByText('Greeting')
    expect(summary.getByText('Say hello')).toBeVisible()
    expect(summary.queryByText('ui.notify')).not.toBeInTheDocument()
    const commands = registry.get(commandsFacet)
    await runCommand(
      commands.find(
        ({ displayName }) => displayName === 'Hello workshop: Quiet command'
      )!
    )
    const quiet = within(summary.getByText('Quiet command').closest('li')!)
    expect(
      await quiet.findByText('No permission requests observed')
    ).toBeVisible()

    await runCommand(
      commands.find(
        ({ displayName }) => displayName === 'Hello workshop: Say hello'
      )!
    )
    const hello = within(summary.getByText('Say hello').closest('li')!)
    expect(await hello.findByText('ui.notify')).toBeVisible()
    expect(quiet.queryByText('ui.notify')).not.toBeInTheDocument()
    expect(toast).toHaveBeenLastCalledWith('Hello from a local plugin!')
    fireEvent.click(screen.getByRole('button', { name: 'Stop preview' }))
    await vi.waitFor(() =>
      expect(summary.queryByText('Greeting')).not.toBeInTheDocument()
    )
  })

  it('installs from Plugin Builder and manages startup activation without reopening its source', async () => {
    const fixture = pluginStorageFixture()
    const startApp = async () => {
      registry = new Registry()
      await registry.configure([
        editorsExtension,
        executorsExtension,
        createPersonalPluginsExtension(fixture.storage),
      ])
      const manager = registry.required(personalPluginsService)
      await manager.settled()
      return manager
    }
    const commands = () =>
      registry!
        .get(commandsFacet)
        .filter((command) => command.groupId.startsWith('personal.installed-'))
    const manager = await startApp()
    const editors = registry!.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/plugins/hello.zds.ts', hello)
    )
    const instance = requireSuccess(
      editors.createAreaGroup(editor, 'personalPlugins.builder')
    )
    const binding = editors.areaState(instance).value.binding
    if (binding.type !== 'ready') throw new Error('Expected Plugin Builder')
    const Component = binding.Component
    render(<Component editor={editor} instance={instance} active />)
    await screen.findByText('Hello')
    expect(
      screen.queryByRole('region', { name: 'Installed personal plugins' })
    ).not.toBeInTheDocument()
    const install = await screen.findByRole('button', {
      name: 'Allow & install snapshot',
    })
    await vi.waitFor(() => expect(install).toBeEnabled())
    fireEvent.click(install)
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    expect(await screen.findByText('Installed snapshot')).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Switch to development' })
    )
    await vi.waitFor(() =>
      expect(manager.entries.value[0].installation.source.kind).toBe(
        'development'
      )
    )
    expect(manager.entries.value).toHaveLength(1)
    expect(await screen.findByText('Installed for development')).toBeVisible()
    await manager.settled()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to snapshot' }))
    await manager.settled()
    expect(await screen.findByText('Installed snapshot')).toBeVisible()
    expect(commands()).toHaveLength(1)
    const identity = manager.entries.value[0].installation.id
    cleanup()
    editors.closeEditor(editor.id)
    await manager.settled()
    expect(commands()).toHaveLength(1)
    await registry!.dispose()

    const restarted = await startApp()
    expect(restarted.entries.value[0].installation.id).toBe(identity)
    expect(restarted.entries.value[0].installation.version).toBe('3.2.1')
    expect(restarted.entries.value[0].installation.description).toBe(
      'Build your first local command.'
    )
    expect(commands()).toHaveLength(1)
    await runCommand(commands()[0])
    expect(toast).toHaveBeenLastCalledWith('Hello!')
    render(<InstalledPluginsSection registry={registry!} />)
    expect(
      screen.queryByRole('button', { name: 'Open settings' })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Greeting')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hello' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(0))
    await restarted.settled()
    cleanup()
    await registry!.dispose()

    const disabled = await startApp()
    expect(commands()).toHaveLength(0)
    render(<InstalledPluginsSection registry={registry!} />)
    expect(screen.getByRole('checkbox', { name: 'Hello' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hello' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    await disabled.settled()
    fireEvent.click(screen.getByText('Manage access and installation'))
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(0))
    await disabled.settled()
    expect(
      requireSuccess(await fixture.storage.load()).preferences.installations
    ).toEqual([])
  })
})
