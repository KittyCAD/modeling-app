import '@src/lib/projectSession/next/testFeature'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EditorView as CodeMirror } from '@codemirror/view'
import { EditorView } from '@src/lib/editors/EditorView'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorReadOnlyPoliciesFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { signal } from '@preact/signals-core'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import markdownExtension from '@src/lib/markdown/registry'
import markdownSlidesPlugin from '@src/lib/markdownSlides/registry'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { createEmptyPersistedKeymap } from '@src/registry/contracts/keymap'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import keymapExtension from '@src/registry/extensions/keymap'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { contribute, plugins, provide, Registry } from 'plankton'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => createEmptyPersistedKeymap(),
}))

describe('Markdown slides plugin', () => {
  let registry: Registry
  let projects: ReturnType<typeof createProjectSessionService>
  const readOnly = signal(false)

  beforeAll(async () => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  })

  beforeEach(async () => {
    readOnly.value = false
    registry = new Registry()
    projects = createProjectSessionService(testFileOperations)
    await registry.configure([
      commandsExtension,
      keymapExtension,
      provide(fileOperationsService, testFileOperations),
      provide(projectSessionService, projects),
      provideWasmPromise(() => Promise.resolve({} as ModuleType)),
      editorsExtension,
      contribute(editorReadOnlyPoliciesFacet, () => ({
        id: 'test-read-only',
        matches: '.md' as const,
        readOnly,
      })),
      executorsExtension,
      markdownExtension,
      markdownSlidesPlugin,
    ])
  })

  afterEach(async () => {
    cleanup()
    projects.closeProject()
    await registry.dispose()
  })

  it('loads project-relative images in both modes and a sibling stylesheet only in Slides', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'zds-slide-assets-'))
    const project = join(temp, 'project')
    const folder = join(project, 'decks')
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>'
    try {
      await mkdir(folder, { recursive: true })
      await Promise.all([
        writeFile(join(project, 'Copepod drawing.svg'), svg),
        writeFile(join(temp, 'outside.svg'), svg),
        writeFile(join(folder, 'plankton-slides.css'), 'h1 { color: tomato; }'),
      ])
      projects.openProject({
        contents: { name: 'project', path: project, children: [] },
        metadata: { title: 'Project', readWriteAccess: true },
      })
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor(
          join(folder, 'plankton-slides.md'),
          [
            '# Deck <span class="deck-marker" aria-hidden="true"></span>',
            '![Copepod](../Copepod%20drawing.svg)',
            '![Outside](../../outside.svg)',
          ].join('\n\n')
        )
      )
      const instance = requireSuccess(
        editors.createView(editor, 'markdown.slides')
      )
      const { container } = render(
        <EditorView editors={editors} instance={instance} />
      )
      const heading = await screen.findByRole('heading', { name: 'Deck' })
      expect(heading.querySelector('.deck-marker')).toHaveAttribute(
        'aria-hidden',
        'true'
      )
      await vi.waitFor(() => {
        expect(screen.getByRole('img', { name: 'Copepod' })).toHaveAttribute(
          'src',
          expect.stringMatching(/^blob:/)
        )
        expect(container.querySelector('style')?.textContent).toMatch(
          /@scope[\s\S]*color: tomato/
        )
      })
      expect(screen.getByRole('img', { name: 'Outside' })).not.toHaveAttribute(
        'src'
      )

      act(() => {
        editors.setView(instance.id, 'markdown.preview')
      })
      const preview = await screen.findByRole('article', {
        name: 'Markdown preview',
      })
      await vi.waitFor(() => {
        expect(
          within(preview).getByRole('img', { name: 'Copepod' })
        ).toHaveAttribute('src', expect.stringMatching(/^blob:/))
      })
      expect(
        within(preview).getByRole('heading', { name: 'Deck' })
      ).toBeVisible()
      expect(container.querySelector('style')).toBeNull()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('presents top-level slide breaks while keeping fenced code and headings on their slide', async () => {
    const editors = registry.required(editorsService)
    const contents = [
      '    start as code',
      '',
      '# Opening',
      '',
      '```md',
      '---',
      '```',
      '',
      '---',
      '',
      'Second slide',
      '---',
      '',
      '> ---',
      '',
      '***',
      '',
      '---',
      '',
      '# Closing',
      '',
      '<iframe src="https://example.com/"></iframe>',
    ].join('\r\n')
    const editor = requireSuccess(editors.openEditor('talk.md', contents))
    const instance = requireSuccess(
      editors.createView(editor, 'markdown.slides')
    )
    render(<EditorView editors={editors} instance={instance} />)

    expect(
      await screen.findByRole('heading', { name: 'Opening' })
    ).toBeVisible()
    expect(screen.getByText('start as code').closest('pre')).toBeVisible()
    expect(screen.getByText('Slide 1 of 3')).toBeVisible()
    expect(screen.getByText('---')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Second slide' })).toBeVisible()
    expect(screen.getByText('Slide 2 of 3')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Present' }))
    const presentation = await screen.findByRole('dialog', {
      name: 'Slide presentation',
    })
    expect(
      within(presentation).getByRole('heading', { name: 'Second slide' })
    ).toBeVisible()
    const deck = within(presentation).getByRole('region', {
      name: 'Markdown slides',
    })
    await vi.waitFor(() => expect(deck).toHaveFocus())
    fireEvent.keyDown(deck, { key: 'ArrowRight' })
    expect(
      await within(presentation).findByRole('heading', { name: 'Closing' })
    ).toBeVisible()
    expect(
      within(presentation).getByRole('button', { name: 'Next' })
    ).toHaveAttribute('aria-disabled', 'true')
    expect(presentation.querySelector('iframe')).toBeNull()

    fireEvent.keyDown(deck, { key: 'Escape' })
    await vi.waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(screen.getByRole('heading', { name: 'Closing' })).toBeVisible()
  })

  it('navigates with the keymap only while the Slides view has focus', async () => {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('talk.md', '# One\n\n---\n\n# Two\n\n---\n\n# Three')
    )
    const slides = requireSuccess(editors.createView(editor, 'markdown.slides'))
    const code = requireSuccess(editors.createView(editor, 'editors.code'))
    render(
      <>
        <EditorView editors={editors} instance={slides} />
        <EditorView editors={editors} instance={code} />
      </>
    )
    const deck = await screen.findByRole('region', { name: 'Markdown slides' })
    expect(await within(deck).findByText('Slide 1 of 3')).toBeVisible()

    act(() => deck.focus())
    fireEvent.keyDown(deck, { key: 'PageDown' })
    expect(await within(deck).findByText('Slide 2 of 3')).toBeVisible()
    fireEvent.keyDown(deck, { key: ' ' })
    expect(await within(deck).findByText('Slide 3 of 3')).toBeVisible()
    fireEvent.keyDown(deck, { key: ' ', shiftKey: true })
    expect(await within(deck).findByText('Slide 2 of 3')).toBeVisible()
    fireEvent.keyDown(deck, { key: 'Home' })
    expect(await within(deck).findByText('Slide 1 of 3')).toBeVisible()

    const present = within(deck).getByRole('button', { name: 'Present' })
    act(() => present.focus())
    expect(fireEvent.keyDown(present, { key: ' ' })).toBe(true)
    fireEvent.keyDown(present, { key: 'End' })
    expect(await within(deck).findByText('Slide 3 of 3')).toBeVisible()

    const codeView = code.codeView.peek()
    expect(codeView).toBeDefined()
    act(() => codeView?.focus())
    expect(codeView?.contentDOM).toHaveFocus()
    if (!codeView) return
    fireEvent.keyDown(codeView.contentDOM, { key: 'PageUp' })
    expect(within(deck).getByText('Slide 3 of 3')).toBeVisible()
  })

  it('adds after the current slide and removes it through shared document history', async () => {
    const editors = registry.required(editorsService)
    const source = '# Opening\n\n---\n\n# Closing'
    const editor = requireSuccess(editors.openEditor('talk.md', source))
    const instance = requireSuccess(
      editors.createView(editor, 'markdown.slides')
    )
    render(<EditorView editors={editors} instance={instance} />)
    expect(
      await screen.findByRole('heading', { name: 'Opening' })
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Add slide' }))
    expect(
      await screen.findByRole('heading', { name: 'New slide' })
    ).toBeVisible()
    expect(screen.getByText('Slide 2 of 3')).toBeVisible()
    const withNewSlide = '# Opening\n\n---\n\n## New slide\n\n---\n\n# Closing'
    expect(editor.state.doc.toString()).toBe(withNewSlide)

    fireEvent.click(screen.getByRole('button', { name: 'Remove slide' }))
    expect(
      await screen.findByRole('heading', { name: 'Closing' })
    ).toBeVisible()
    expect(editor.state.doc.toString()).toBe(source)
    act(() => {
      editor.undo()
    })
    expect(
      await screen.findByRole('heading', { name: 'New slide' })
    ).toBeVisible()
    expect(editor.state.doc.toString()).toBe(withNewSlide)
  })

  it('adds a first slide to a blank buffer and can remove the only slide', async () => {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(editors.openEditor('talk.md', ''))
    const instance = requireSuccess(
      editors.createView(editor, 'markdown.slides')
    )
    render(<EditorView editors={editors} instance={instance} />)
    const add = screen.getByRole('button', { name: 'Add slide' })
    const remove = screen.getByRole('button', { name: 'Remove slide' })
    await vi.waitFor(() => expect(add).toBeEnabled())
    expect(remove).toBeDisabled()
    fireEvent.click(add)
    expect(
      await screen.findByRole('heading', { name: 'New slide' })
    ).toBeVisible()
    fireEvent.click(remove)
    expect(await screen.findByText('No slides')).toBeVisible()
    expect(editor.state.doc.toString()).toBe('')
    act(() => {
      readOnly.value = true
    })
    expect(add).toBeDisabled()
  })

  it('edits only the clicked Markdown block and shares undo with Code', async () => {
    const editors = registry.required(editorsService)
    const contents =
      '# Opening\n\n**Repeated**\n\n---\n\n# Closing\n\n**Repeated**'
    const editor = requireSuccess(
      editors.openEditor('talk.md', contents.replaceAll('\n', '\r\n'))
    )
    const slides = requireSuccess(editors.createView(editor, 'markdown.slides'))
    const code = requireSuccess(editors.createView(editor, 'editors.code'))
    render(
      <>
        <EditorView editors={editors} instance={slides} />
        <EditorView editors={editors} instance={code} />
      </>
    )
    expect(
      await screen.findByRole('heading', { name: 'Opening' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByText('Repeated', { selector: 'strong' }))
    const textbox = screen.getByRole('textbox', { name: 'Edit slide Markdown' })
    expect(textbox).toHaveFocus()
    const inline = requireSuccess(
      CodeMirror.findFromDOM(textbox) ?? new Error('Missing inline editor')
    )
    expect(inline.state.doc.toString()).toBe('**Repeated**')
    fireEvent.keyDown(textbox, { key: 'ArrowLeft' })
    expect(screen.getByText('Slide 2 of 2')).toBeVisible()

    act(() =>
      inline.dispatch({ changes: { from: 2, to: 10, insert: 'Changed' } })
    )
    expect(editor.state.doc.toString()).toBe(
      '# Opening\n\n**Repeated**\n\n---\n\n# Closing\n\n**Changed**'
    )
    expect(code.codeView.peek()?.state.doc.toString()).toBe(
      editor.state.doc.toString()
    )
    fireEvent.keyDown(textbox, { key: 'z', ctrlKey: true })
    expect(editor.state.doc.toString()).toBe(contents)
    expect(inline.state.doc.toString()).toBe('**Repeated**')
    fireEvent.keyDown(textbox, { key: 'z', ctrlKey: true, shiftKey: true })

    fireEvent.keyDown(textbox, { key: 'Escape' })
    expect(
      screen.queryByRole('textbox', { name: 'Edit slide Markdown' })
    ).toBeNull()
    expect(
      await screen.findByText('Changed', { selector: 'strong' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Present' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByText('Changed'))
    expect(within(dialog).queryByRole('textbox')).toBeNull()
  })

  it('closes the inline editor when another view replaces the document', async () => {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('talk.md', '# Old\n\nText')
    )
    const instance = requireSuccess(
      editors.createView(editor, 'markdown.slides')
    )
    render(<EditorView editors={editors} instance={instance} />)
    const heading = await screen.findByRole('heading', { name: 'Old' })
    act(() => heading.focus())
    fireEvent.keyDown(heading, { key: 'Enter' })
    expect(
      screen.getByRole('textbox', { name: 'Edit slide Markdown' })
    ).toHaveFocus()

    act(() =>
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: '# New' },
      })
    )
    expect(await screen.findByRole('heading', { name: 'New' })).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    act(() => {
      readOnly.value = true
    })
    fireEvent.click(screen.getByRole('heading', { name: 'New' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(editor.state.doc.toString()).toBe('# New')
  })

  it('updates from unsaved edits and returns to Markdown preview when disabled', async () => {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('talk.md', '# One\n\n---\n\n# Two')
    )
    const instance = requireSuccess(editors.createView(editor))
    render(<EditorView editors={editors} instance={instance} />)
    const preview = await screen.findByRole('article', {
      name: 'Markdown preview',
    })
    expect(within(preview).getByRole('heading', { name: 'Two' })).toBeVisible()

    act(() => {
      editors.setView(instance.id, 'markdown.slides')
    })
    expect(await screen.findByText('Slide 1 of 2')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    act(() =>
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: '# Unsaved' },
      })
    )
    expect(
      await screen.findByRole('heading', { name: 'Unsaved' })
    ).toBeVisible()
    expect(screen.getByText('Slide 1 of 1')).toBeVisible()

    const plugin = registry
      .get(plugins)
      .find(({ id }) => id === 'markdown.slides')
    expect(plugin).toBeDefined()
    if (!plugin) return
    await act(async () => registry.required(plugin.service).disable())
    await vi.waitFor(() =>
      expect(
        editors.viewState(instance).value.available.map(({ id }) => id)
      ).not.toContain('markdown.slides')
    )
    expect(
      await screen.findByRole('article', { name: 'Markdown preview' })
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Unsaved' })).toBeVisible()
  })
})
