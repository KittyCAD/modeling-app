import '@src/lib/projectSession/next/testFeature'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { vi, afterEach, beforeAll, describe, expect, it } from 'vitest'
vi.mock('react-hot-toast', () => ({ default: vi.fn(), toast: vi.fn() }))
import toast from 'react-hot-toast'
import helloSource from '@root/examples/community-plugins/hello.zds.ts?raw'
import slidesSource from '@root/examples/community-plugins/markdown-slides.zds.ts?raw'
import rustSource from '@root/examples/community-plugins/count-lines.zds.rs?raw'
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
import { EditorView as CodeMirror } from '@codemirror/view'
import { EditorView } from '@src/lib/editors/EditorView'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorsService,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import communityPlugins, {
  createCommunityPluginsExtension,
} from '@src/lib/communityPlugins/registry'
import { communityPluginsService } from '@src/lib/communityPlugins/registry/contract'
import { InstalledPluginsSection } from '@src/lib/communityPlugins/InstalledPlugins'
import { pluginStorageFixture } from '@src/lib/communityPlugins/testSupport'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { commandsFacet } from '@src/registry/contracts/commands'
import { parsePluginManifest } from '@src/lib/communityPlugins/source'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { commandsExtension } from '@src/registry/extensions/commands'
import keymapExtension from '@src/registry/extensions/keymap'
import { createEmptyPersistedKeymap } from '@src/registry/contracts/keymap'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  createRustWorkerHandler,
  type RustWorkerReply,
  type RustWorkerRequest,
} from '@src/lib/communityPlugins/rustGuest'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => createEmptyPersistedKeymap(),
}))

const hello = `import type { Activate } from '@zoo/zds-plugin'
const activate: Activate = zds => zds.contribute('command', { id: 'hello', title: 'Say hello', run: () => zds.ui.notify('Hello!') })
export default {
  metadata: {
    id: "hello",
    name: "Hello",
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
    vi.unstubAllGlobals()
  })

  it('keeps the original compiled Rust plugin working after a failed update and restart', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        private readonly handle = createRustWorkerHandler()
        onmessage?: (event: { data: RustWorkerReply }) => void
        postMessage(request: RustWorkerRequest) {
          void this.handle(request).then((data) => this.onmessage?.({ data }))
        }
        terminate() {}
      }
    )
    const originalBuild = await readFile(
      resolve(import.meta.dirname, '../fixtures/count-lines-original.wasm')
    )
    const server = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Response(new Uint8Array(originalBuild), {
            headers: { 'Content-Type': 'application/wasm' },
          })
      )
      .mockImplementationOnce(
        () =>
          new Response('error: expected expression\n --> plugin.rs:9:5', {
            status: 422,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
      )
    vi.stubGlobal('fetch', server)
    registry = new Registry()
    const storage = pluginStorageFixture()
    const projects = createProjectSessionService(testFileOperations)
    projectPath = await mkdtemp(resolve(tmpdir(), 'zds-rust-plugin-'))
    await registry.configure([
      editorsExtension,
      executorsExtension,
      provide(projectSessionService, projects),
      provide(fileOperationsService, testFileOperations),
      createCommunityPluginsExtension(storage.storage),
    ])
    projects.openProject({
      contents: { name: 'plugins', path: projectPath, children: [] },
      metadata: { title: 'Plugins', readWriteAccess: true },
    })
    const manager = registry.required(communityPluginsService)
    await manager.settled()
    const editors = registry.required(editorsService)
    const plugin = requireSuccess(
      editors.openEditor(resolve(projectPath, 'count-lines.zds.rs'), rustSource)
    )
    const view = requireSuccess(editors.createView(plugin))
    render(<EditorView editors={editors} instance={view} />)

    const install = () => screen.getByRole('button', { name: 'Install plugin' })
    const build = () =>
      screen.getByRole('button', { name: 'Build for installation' })
    expect(install()).toBeDisabled()
    expect(server).not.toHaveBeenCalled()
    fireEvent.click(build())
    const approve = await screen.findByRole('checkbox', {
      name: 'Approve the requested plugin permissions',
    })
    expect(install()).toBeDisabled()
    expect(new TextDecoder().decode(server.mock.calls[0][1].body)).toBe(
      rustSource
    )
    fireEvent.click(approve)
    fireEvent.click(install())
    const installed = screen.getByRole('region', { name: 'Keep it installed' })
    await vi.waitFor(() =>
      expect(within(installed).getByRole('status')).toHaveTextContent('Running')
    )

    fireEvent.click(build())
    expect(await screen.findByRole('alert')).toHaveTextContent('plugin.rs:9:5')
    expect(
      screen.queryByRole('button', { name: 'Update plugin' }) ?? install()
    ).toBeDisabled()
    await act(async () => {
      await manager.restore()
    })
    expect(manager.entries.value[0].installation.name).toBe('Count lines')
    const mode = registry
      .get(editorViewsFacet)
      .find(({ label }) => label === 'Line count')
    if (!mode)
      throw new Error('Expected the restored plugin to publish Line count')
    const markdown = requireSuccess(
      editors.openEditor(resolve(projectPath, 'lines.md'), 'First\n\nThird\n')
    )
    const markdownView = requireSuccess(editors.createView(markdown, mode.id))
    cleanup()
    render(<EditorView editors={editors} instance={markdownView} />)
    expect(
      await screen.findByRole('heading', { name: '3 lines' })
    ).toBeVisible()
    expect(server).toHaveBeenCalledTimes(2)
  })

  it('opens Plugin Builder after an unnamed buffer gets a plugin filename', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      createCommunityPluginsExtension(pluginStorageFixture().storage),
    ])
    const editors = registry.required(editorsService)
    const plugin = requireSuccess(editors.createEditor(slidesSource))
    const view = requireSuccess(editors.createView(plugin))

    batch(() => {
      requireSuccess(
        editors.setSource(plugin.id, '/project/markdown-slides.zds.ts')
      )
    })
    render(<EditorView editors={editors} instance={view} />)

    expect(
      await screen.findByRole('region', { name: 'Approve access to run' })
    ).toBeVisible()
  })

  it('presents with guest-defined controls and project media, and applies undoable edits', async () => {
    registry = new Registry()
    const fixture = pluginStorageFixture()
    const projects = createProjectSessionService(testFileOperations)
    projectPath = await mkdtemp(resolve(tmpdir(), 'zds-plugin-slides-'))
    await writeFile(
      resolve(projectPath, 'cover.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>'
    )
    await writeFile(
      resolve(projectPath, 'plankton-slides.css'),
      '.slides-container:has(.plankton-slides-marker) h1 { color: tomato; }'
    )
    await registry.configure([
      commandsExtension,
      keymapExtension,
      provideWasmPromise(() => Promise.resolve({} as ModuleType)),
      provide(projectSessionService, projects),
      provide(fileOperationsService, testFileOperations),
      editorsExtension,
      executorsExtension,
      createCommunityPluginsExtension(fixture.storage),
    ])
    projects.openProject({
      contents: { name: 'docs', path: projectPath, children: [] },
      metadata: { title: 'Project', readWriteAccess: true },
    })
    const editors = registry.required(editorsService)
    const plugin = requireSuccess(
      editors.openEditor(
        '/project/slides.zds.ts',
        slidesSource.replace("text: 'Present'", "text: 'Start demo'")
      )
    )
    const builder = requireSuccess(
      editors.createView(plugin, 'communityPlugins.builder')
    )
    render(<EditorView editors={editors} instance={builder} />)
    const access = within(
      screen.getByRole('region', { name: 'Approve access to run' })
    )
    expect(
      await access.findByText(/Read a snapshot of that open document/)
    ).toBeVisible()
    expect(access.getByText(/Apply a proposed text edit/)).toBeVisible()
    expect(
      access.getByText(/Read and process matching documents/)
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeDisabled()
    fireEvent.click(
      screen.getByLabelText('Approve the requested plugin permissions')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start preview' }))
    await vi.waitFor(() =>
      expect(
        registry
          ?.get(editorViewsFacet)
          .some(({ label }) => label === 'Plugin slides')
      ).toBe(true)
    )
    const mode = registry
      .get(editorViewsFacet)
      .find(({ label }) => label === 'Plugin slides')!
    const capability = registry
      .get(executorCapabilityFacet)
      .find(({ id }) => id.endsWith('.executor.split'))!
    const cover = [
      '<span class="plankton-slides-marker" aria-hidden="true"></span>',
      '',
      '![Copepod](cover.svg)',
      '![Remote](https://example.com/cover.png)',
      '',
      '---',
      '',
      '# Closing',
      '',
      '![[cover.svg]]',
    ].join('\n')
    const first = requireSuccess(
      editors.openEditor(
        resolve(projectPath, 'plankton-slides.md'),
        '# Opening ' + cover
      )
    )
    const second = requireSuccess(
      editors.openEditor(resolve(projectPath, 'other.md'), '# Other')
    )
    const firstView = requireSuccess(editors.createView(first, mode.id))
    const secondView = requireSuccess(editors.createView(second))
    expect(editors.viewState(secondView).value.selected?.id).toBe(
      'editors.code'
    )
    const lease = requireSuccess(
      registry.required(executorsService).acquireExecutor(second)
    )
    try {
      await lease.executor.run(capability)
      expect(lease.executor.result(capability).value.error?.message).toMatch(
        /authorized document view/
      )
    } finally {
      lease.release()
    }
    render(
      <>
        <section aria-label="First document">
          <EditorView editors={editors} instance={firstView} />
        </section>
        <section aria-label="Second document">
          <EditorView editors={editors} instance={secondView} />
        </section>
      </>
    )
    const view = within(screen.getByRole('region', { name: 'First document' }))
    const other = within(
      screen.getByRole('region', { name: 'Second document' })
    )
    expect(await view.findByRole('heading', { name: 'Opening' })).toBeVisible()
    await vi.waitFor(() =>
      expect(view.getByRole('img', { name: 'Copepod' })).toHaveAttribute(
        'src',
        expect.stringMatching(/^blob:/)
      )
    )
    expect(view.queryByRole('img', { name: 'Remote' })).toBeNull()
    act(() =>
      first.dispatch({ changes: { from: 2, to: 9, insert: 'Unsaved opening' } })
    )
    expect(
      await view.findByRole('heading', { name: 'Unsaved opening' })
    ).toBeVisible()
    expect(other.queryByRole('heading')).toBeNull()
    const requestFullscreen = vi.fn(async () => {})
    const fullscreen = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestFullscreen'
    )
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      value: requestFullscreen,
      configurable: true,
    })
    try {
      fireEvent.click(view.getByRole('button', { name: 'Start demo' }))
      const dialog = await screen.findByRole('dialog', {
        name: 'Slide presentation',
      })
      const slides = within(dialog)
      expect(requestFullscreen).toHaveBeenCalled()
      expect(dialog.querySelector('style')).toHaveTextContent(/@scope.*tomato/s)
      expect(
        slides.getByRole('heading', { name: 'Unsaved opening' })
      ).toBeVisible()
      expect(slides.queryByRole('button', { name: 'Previous' })).toBeNull()
      expect(
        slides.getByRole('button', { name: 'Next' })
      ).not.toHaveTextContent('Next')
      const deck = slides.getByRole('region', { name: 'Plugin slides' })
      act(() => deck.focus())
      fireEvent.keyDown(deck, { key: 'ArrowRight' })
      expect(slides.getByRole('heading', { name: 'Closing' })).toBeVisible()
      fireEvent.click(slides.getByRole('heading', { name: 'Closing' }))
      expect(
        slides.queryByRole('textbox', { name: 'Edit slide Markdown' })
      ).toBeNull()
      expect(slides.getByRole('button', { name: 'Previous' })).toBeEnabled()
      expect(slides.queryByRole('button', { name: 'Next' })).toBeNull()
      expect(slides.getByRole('img', { name: 'cover.svg' })).toBeVisible()
      fireEvent.click(slides.getByRole('button', { name: 'Exit presentation' }))
      expect(
        screen.queryByRole('dialog', { name: 'Slide presentation' })
      ).toBeNull()
    } finally {
      if (fullscreen)
        Object.defineProperty(
          HTMLElement.prototype,
          'requestFullscreen',
          fullscreen
        )
      else Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen')
    }
    await vi.waitFor(() =>
      expect(view.getByRole('button', { name: 'Start demo' })).toHaveFocus()
    )
    expect(view.getByRole('heading', { name: 'Closing' })).toBeVisible()

    const apply = view.getByRole('button', { name: 'Add slide' })
    fireEvent.click(view.getByRole('heading', { name: 'Closing' }))
    const textbox = view.getByRole('textbox', { name: 'Edit slide Markdown' })
    expect(textbox).toHaveFocus()
    const inline = requireSuccess(
      CodeMirror.findFromDOM(textbox) ?? new Error('Missing inline editor')
    )
    expect(inline.state.doc.toString()).toBe('# Closing')
    fireEvent.keyDown(textbox, { key: 'ArrowLeft' })
    expect(view.getByRole('status')).toHaveTextContent('Slide 2 of 2')
    await act(async () => {
      inline.dispatch({ changes: { from: 2, to: 9, insert: 'Edited' } })
    })
    await vi.waitFor(() => {
      expect(apply).toBeEnabled()
      expect(textbox).toHaveFocus()
    })
    expect(first.state.doc.toString()).toBe(
      '# Unsaved opening ' + cover.replace('# Closing', '# Edited')
    )
    await act(async () => {
      first.undo()
    })
    expect(inline.state.doc.toString()).toBe('# Closing')
    fireEvent.keyDown(textbox, { key: 'Escape' })
    expect(await view.findByRole('heading', { name: 'Closing' })).toBeVisible()
    await vi.waitFor(() => expect(apply).toBeEnabled())
    fireEvent.click(apply)
    expect(first.state.doc.toString()).toBe(
      '# Unsaved opening ' + cover + '\n\n---\n\n## Draft slide\n'
    )
    expect(second.state.doc.toString()).toBe('# Other')
    await vi.waitFor(() => expect(apply).toBeEnabled())
    act(() => {
      first.undo()
    })
    expect(first.state.doc.toString()).toBe('# Unsaved opening ' + cover)
    act(() => {
      editors.setView(secondView.id, mode.id)
    })
    expect(await other.findByRole('heading', { name: 'Other' })).toBeVisible()
    fireEvent.click(other.getByRole('button', { name: 'Add slide' }))
    expect(second.state.doc.toString()).toBe(
      '# Other\n\n---\n\n## Draft slide\n'
    )
    await act(async () => {
      projects.closeProject()
    })
    expect(first.signal.aborted).toBe(true)
    expect(second.signal.aborted).toBe(true)
  })
  it('starts only after approval, reloads an edited buffer, and withdraws commands when the document closes', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      communityPlugins,
    ])
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/plugins/hello.zds.ts', hello)
    )
    const instance = requireSuccess(
      editors.createView(editor, 'communityPlugins.builder')
    )
    const binding = editors.viewState(instance).value.binding
    if (binding.type !== 'ready') throw new Error('Expected Plugin Builder')
    const Component = binding.Component
    render(<Component editor={editor} instance={instance} active />)
    const commands = () =>
      registry!
        .get(commandsFacet)
        .filter((command) => command.groupId.startsWith('community.'))
    await screen.findByText('Hello')
    expect(
      screen.getByText('Build your first local command.', { selector: 'p' })
    ).toBeVisible()
    expect(commands()).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Start preview' })).toBeDisabled()
    fireEvent.click(
      await screen.findByLabelText('Allow this plugin to show notifications')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start preview' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    commands()[0].onSubmit()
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
    commands()[0].onSubmit()
    expect(toast).toHaveBeenLastCalledWith('Edited!')
    const edited = commands()[0]
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello.replace(
          "() => zds.ui.notify('Hello!')",
          '{ callback: 0 }'
        ),
      },
    })
    await screen.findByText('Expected a registered command callback')
    expect(commands()[0]).toBe(edited)
    commands()[0].onSubmit()
    expect(toast).toHaveBeenLastCalledWith('Edited!')

    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: hello.replace('id: "hello"', 'id: "replacement"'),
      },
    })
    await screen.findByText('replacement')
    await vi.waitFor(() =>
      expect(
        screen.getByLabelText('Allow this plugin to show notifications')
      ).not.toBeChecked()
    )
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
      communityPlugins,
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
      editors.createView(editor, 'communityPlugins.builder')
    )
    const binding = editors.viewState(instance).value.binding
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
    fireEvent.click(profile.getByRole('button', { name: 'Save profile' }))
    expect(
      header.getByRole('heading', { name: 'Hello workshop' })
    ).toBeVisible()
    fireEvent.click(
      screen.getByLabelText('Request permission: Show notifications')
    )
    expect(
      requireSuccess(parsePluginManifest(editor.contents.value)).permissions
    ).toEqual(['ui.notify'])

    const summary = within(
      screen.getByRole('region', { name: 'Contributions' })
    )
    expect(summary.queryByText('Greeting')).not.toBeInTheDocument()
    const approval = await screen.findByLabelText(
      'Allow this plugin to show notifications'
    )
    const preview = screen.getByRole('button', { name: 'Start preview' })
    expect(preview).toBeDisabled()
    fireEvent.click(approval)
    fireEvent.click(preview)

    await summary.findByText('Greeting')
    expect(summary.getByText('Say hello')).toBeVisible()
    expect(summary.queryByText('ui.notify')).not.toBeInTheDocument()
    const commands = registry.get(commandsFacet)
    commands
      .find(
        ({ displayName }) => displayName === 'Hello workshop: Quiet command'
      )!
      .onSubmit()
    const quiet = within(summary.getByText('Quiet command').closest('li')!)
    expect(
      await quiet.findByText('No permission requests observed')
    ).toBeVisible()

    commands
      .find(({ displayName }) => displayName === 'Hello workshop: Say hello')!
      .onSubmit()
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
        createCommunityPluginsExtension(fixture.storage),
      ])
      const manager = registry.required(communityPluginsService)
      await manager.settled()
      return manager
    }
    const commands = () =>
      registry!
        .get(commandsFacet)
        .filter((command) => command.groupId.startsWith('community.installed-'))
    const manager = await startApp()
    const editors = registry!.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/plugins/hello.zds.ts', hello)
    )
    const instance = requireSuccess(
      editors.createView(editor, 'communityPlugins.builder')
    )
    const binding = editors.viewState(instance).value.binding
    if (binding.type !== 'ready') throw new Error('Expected Plugin Builder')
    const Component = binding.Component
    render(<Component editor={editor} instance={instance} active />)
    await screen.findByText('Hello')
    expect(
      screen.queryByRole('region', { name: 'Installed community plugins' })
    ).not.toBeInTheDocument()
    expect(screen.getByText('Not installed')).toBeVisible()
    fireEvent.click(
      await screen.findByLabelText('Allow this plugin to show notifications')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Install snapshot' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    expect(screen.getByText('Installed snapshot')).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Switch to development' })
    )
    await vi.waitFor(() =>
      expect(manager.entries.value[0].installation.source.kind).toBe(
        'development'
      )
    )
    expect(manager.entries.value).toHaveLength(1)
    expect(screen.getByText('Installed for development')).toBeVisible()
    await manager.settled()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to snapshot' }))
    await manager.settled()
    expect(screen.getByText('Installed snapshot')).toBeVisible()
    expect(commands()).toHaveLength(1)
    const identity = manager.entries.value[0].installation.id
    cleanup()
    editors.closeEditor(editor.id)
    await manager.settled()
    expect(commands()).toHaveLength(1)
    await registry!.dispose()

    const restarted = await startApp()
    expect(restarted.entries.value[0].installation.id).toBe(identity)
    expect(restarted.entries.value[0].installation.description).toBe(
      'Build your first local command.'
    )
    expect(commands()).toHaveLength(1)
    commands()[0].onSubmit()
    expect(toast).toHaveBeenLastCalledWith('Hello!')
    render(<InstalledPluginsSection registry={registry!} />)
    expect(
      screen.getByText(/This version does not declare settings/)
    ).toBeVisible()
    expect(screen.queryByLabelText('Greeting')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Enabled, including on startup'))
    await vi.waitFor(() => expect(commands()).toHaveLength(0))
    await restarted.settled()
    cleanup()
    await registry!.dispose()

    const disabled = await startApp()
    expect(commands()).toHaveLength(0)
    render(<InstalledPluginsSection registry={registry!} />)
    expect(
      screen.getByLabelText('Enabled, including on startup')
    ).not.toBeChecked()
    fireEvent.click(screen.getByLabelText('Enabled, including on startup'))
    await vi.waitFor(() => expect(commands()).toHaveLength(1))
    await disabled.settled()
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
    await vi.waitFor(() => expect(commands()).toHaveLength(0))
    await disabled.settled()
    expect(
      requireSuccess(await fixture.storage.load()).preferences.grants
    ).toEqual([])
  })
})
