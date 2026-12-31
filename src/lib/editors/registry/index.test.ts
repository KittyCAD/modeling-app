import { projectEdits } from '@src/lib/projectSession/projectEdits'
import { createEditorSave } from '@src/lib/save/save'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import {
  requireSuccess,
  codeSurface,
  presentation,
} from '@src/lib/editors/testViews'
import { language } from '@codemirror/language'
import { EditorState, Transaction } from '@codemirror/state'
import {
  factory as defineFactory,
  Registry,
  provide,
  contribute,
  slot as createSlot,
  type InputOf,
} from 'plankton'
import { signal } from '@preact/signals-core'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionExtension } from '@src/lib/projectSession/registry'
import {
  editorCapabilityFacet,
  codeEditorsExtensionFacet,
  editorsService,
  type CodeEditorExtension,
} from '@src/lib/editors/registry/contract'
import editorsExtension from '@src/lib/editors/registry'
import kclExtension from '@src/lib/kcl/registry'
import markdownExtension from '@src/lib/markdown/registry'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
describe('editors extension', () => {
  let registry: Registry
  const readFile = vi.fn<(src: string) => Promise<Uint8Array>>()
  beforeAll(async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
  })
  beforeEach(async () => {
    readFile
      .mockReset()
      .mockResolvedValue(new TextEncoder().encode('file contents'))
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      kclExtension,
      markdownExtension,
      createProjectSessionExtension(
        defineFactory({
          create: () => {
            const operations = { ...testFileOperations, readFile }
            return {
              exports: { operations },
              items: [
                provide(fileOperationsService, operations),
                provide(
                  projectOperationsService,
                  createProjectOperations({
                    operations,
                    wasm: () =>
                      Promise.reject(
                        new Error('Editor tests must not load WASM')
                      ),
                  })
                ),
              ],
            }
          },
        })
      ),
    ])
  })
  afterEach(async () => {
    await registry.dispose()
  })
  const loadFile = (src: string) =>
    loadProjectEditor(
      src,
      registry.required(editorsService),
      () => registry.optional(projectSessionService),
      () => registry.required(fileOperationsService),
      { reuseExisting: true }
    )
  const selectProject = (path = '/project') =>
    registry.required(projectSessionService).openProject({
      contents: {
        name: 'project',
        path,
        children: [
          {
            name: 'main.kcl',
            path: `${path}/main.kcl`,
            children: null,
          },
          {
            name: 'notes.md',
            path: `${path}/notes.md`,
            children: null,
          },
        ],
      },
      metadata: {
        title: 'Project',
        readWriteAccess: true,
      },
    })
  it('keeps an Editor bound to its retained opening until the last owner releases it', async () => {
    const service = registry.required(editorsService)
    const first = selectProject('/one')
    const release = requireSuccess(
      registry.required(projectSessionService).retain(first)
    )
    const original = requireSuccess(await loadFile('/one/main.kcl'))
    const second = selectProject('/two')
    const other = requireSuccess(await loadFile('/two/main.kcl'))
    expect(service.openingFor(original)).toBe(first)
    expect(service.openingFor(other)).toBe(second)
    release()
    expect(original.signal.aborted).toBe(true)
    expect(service.openingFor(original)).toBeUndefined()
    expect(other.signal.aborted).toBe(false)
  })
  it('applies a background turn to the retained editor after the last tab closes', async () => {
    const projects = registry.required(projectSessionService)
    const editors = registry.required(editorsService)
    const opening = selectProject('/one')
    const closeTab = requireSuccess(projects.retain(opening))
    const endTurn = requireSuccess(projects.retain(opening))
    const editor = requireSuccess(await loadFile('/one/main.kcl'))
    const saving = createEditorSave(() => [])
    const cleanup: Array<() => void> = []
    saving.setup({ editor, onDispose: (stop) => cleanup.push(stop) })
    const started = Promise.withResolvers<undefined>()
    const write = Promise.withResolvers<undefined>()
    const edits = projectEdits(
      opening,
      {
        applyEdits: async () => {
          started.resolve(undefined)
          await write.promise
        },
      },
      editors,
      saving.service
    )
    const pending = edits.applyEdits('/one', [
      { path: '/one/main.kcl', contents: 'updated' },
    ])
    await started.promise
    selectProject('/two')
    const other = requireSuccess(await loadFile('/two/main.kcl'))
    closeTab()
    write.resolve(undefined)
    await pending
    expect(editor.contents.peek()).toBe('updated')
    expect(saving.service.state(editor).peek().dirty).toBe(false)
    expect(other.contents.peek()).toBe('file contents')
    endTurn()
    expect(editor.signal.aborted).toBe(true)
    expect(other.signal.aborted).toBe(false)
    for (const stop of cleanup) stop()
    saving.dispose()
  })
  it('only lists views whose editor belongs to the requested project opening', () => {
    const service = registry.required(editorsService)
    const standalone = requireSuccess(service.createEditor())
    const first = selectProject()
    requireSuccess(service.createAreaGroup(standalone))
    const owned = requireSuccess(service.createEditor())
    const view = requireSuccess(service.createAreaGroup(owned))
    expect(service.currentProjectAreaGroups.value).toEqual([view])
    expect(service.areaGroupsForProject(first)).toEqual([view])
    registry.required(projectSessionService).closeProject()
    const reopened = selectProject()
    expect(service.areaGroupsForProject(first)).toEqual([])
    expect(service.areaGroupsForProject(reopened)).toEqual([])
    expect(service.currentProjectAreaGroups.value).toEqual([])
  })
  it('creates a fully populated view synchronously without reading storage', () => {
    const service = registry.required(editorsService)
    const editor = requireSuccess(
      service.openEditor('/main.kcl', 'initial contents')
    )
    expect(
      codeSurface(
        registry.required(editorsService),
        editor
      ).state.doc.toString()
    ).toBe('initial contents')
    expect(service.editors.value).toEqual([editor])
    expect(readFile).not.toHaveBeenCalled()
  })
  it('uses CodeMirror offsets for CRLF files before the first edit', () => {
    const service = registry.required(editorsService)
    const editor = requireSuccess(
      service.openEditor('/main.kcl', 'a = 1\r\nb = 2\r\n')
    )
    const start = editor.contents.peek().indexOf('b')
    expect(start).toBe(editor.state.doc.line(2).from)
    editor.dispatch({ changes: { from: start, to: start + 1, insert: 'c' } })
    expect(editor.contents.peek()).toBe('a = 1\nc = 2\n')
  })
  it('tracks independent editor instances for the same source', () => {
    const service = registry.required(editorsService)
    const src = '/projects/bracket/main.kcl'
    const first = requireSuccess(service.openEditor(src, ''))
    const second = requireSuccess(service.openEditor(src, ''))
    expect(first.id).not.toBe(second.id)
    expect(service.editors.value).toEqual([first, second])
    service.closeEditor(first.id)
    expect(service.editors.value).toEqual([second])
    service.closeEditor(second.id)
    expect(service.editors.value).toEqual([])
  })
  it('reuses the current buffer without rereading disk', async () => {
    selectProject()
    const src = '/project/main.kcl'
    const pending = loadFile(src)
    const service = registry.required(editorsService)
    expect(service.editors.value).toEqual([])
    const editor = requireSuccess(await pending)
    editor.dispatch({ changes: { from: 0, insert: 'unsaved ' } })
    const reopened = requireSuccess(await loadFile(src))
    expect(reopened).toBe(editor)
    expect(reopened.contents.peek()).toBe('unsaved file contents')
    expect(service.editors.value).toEqual([editor])
    expect(readFile).toHaveBeenCalledTimes(1)
  })
  it('opens a project file with no registered editor language', async () => {
    const file = (path: string) => ({
      name: path,
      path: `/project/${path}`,
      children: null,
    })
    const sessions = registry.required(projectSessionService)
    sessions.openProject({
      contents: {
        name: 'project',
        path: '/project',
        children: [
          file('README'),
          file('photo.png'),
          {
            name: 'parts',
            path: '/project/parts',
            children: [
              {
                name: 'main.kcl',
                path: '/project/parts/main.kcl',
                children: null,
              },
              {
                name: 'notes.md',
                path: '/project/parts/notes.md',
                children: null,
              },
            ],
          },
          {
            name: 'folder.txt',
            path: '/project/folder.txt',
            children: [],
          },
        ],
      },
      metadata: {
        title: 'Project',
        readWriteAccess: true,
      },
    })
    await loadFile('/project/photo.png')
    expect(registry.required(editorsService).editors.value[0].src.value).toBe(
      '/project/photo.png'
    )
  })
  it('refuses to load a file from a previous project', async () => {
    selectProject('/first')
    selectProject('/second')
    await expect(loadFile('/first/main.kcl')).resolves.toBeInstanceOf(Error)
    expect(readFile).not.toHaveBeenCalled()
  })
  it('opens an empty file', async () => {
    selectProject()
    readFile.mockResolvedValueOnce(new Uint8Array())
    await loadFile('/project/main.kcl')
    expect(
      registry.required(editorsService).editors.value[0].contents.value
    ).toBe('')
  })
  it('returns read failures without registering an editor', async () => {
    selectProject()
    const failure = new Error('File is unreadable')
    readFile.mockRejectedValueOnce(failure)
    await expect(loadFile('/project/main.kcl')).resolves.toBe(failure)
    expect(registry.required(editorsService).editors.value).toEqual([])
  })
  it.each(['switch', 'close', 'dispose'] as const)(
    'discards an in-flight read after project %s',
    async (action) => {
      selectProject()
      const editors = registry.required(editorsService)
      const pendingRead = Promise.withResolvers<Uint8Array>()
      readFile.mockReturnValueOnce(pendingRead.promise)
      const pendingOpen = loadFile('/project/main.kcl')
      if (action === 'switch') selectProject('/other')
      else if (action === 'close')
        registry.required(projectSessionService).closeProject()
      else await registry.dispose()
      pendingRead.resolve(new TextEncoder().encode('late contents'))
      await expect(pendingOpen).resolves.toBeInstanceOf(Error)
      expect(editors.editors.value).toEqual([])
    }
  )
  it('keeps concurrent reads bound to their own source and contents', async () => {
    selectProject()
    const first = Promise.withResolvers<Uint8Array>()
    const second = Promise.withResolvers<Uint8Array>()
    readFile
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const openFirst = loadFile('/project/main.kcl')
    const openSecond = loadFile('/project/notes.md')
    second.resolve(new TextEncoder().encode('second contents'))
    await openSecond
    first.resolve(new TextEncoder().encode('first contents'))
    await openFirst
    expect(
      registry
        .required(editorsService)
        .editors.value.map(({ src, contents }) => ({
          src: src.value,
          contents: contents.value,
        }))
    ).toEqual([
      {
        src: '/project/notes.md',
        contents: 'second contents',
      },
      {
        src: '/project/main.kcl',
        contents: 'first contents',
      },
    ])
  })
  it.each([
    ['/main.kcl', true],
    ['/notes.md', false],
  ])(
    'applies only matching and wildcard capabilities to %s',
    async (src, isKcl) => {
      const _codeEditorsExtensionContribution: InputOf<
        typeof codeEditorsExtensionFacet
      > = {
        id: 'common.tab-size',
        matches: '*',
        extensions: EditorState.tabSize.of(2),
      }
      const _codeEditorsExtensionContribution2: InputOf<
        typeof codeEditorsExtensionFacet
      > = {
        id: 'kcl.read-only',
        matches: '.kcl',
        extensions: EditorState.readOnly.of(true),
      }
      await registry.configure([
        editorsExtension,
        kclExtension,
        markdownExtension,
        [
          contribute(
            codeEditorsExtensionFacet,
            () => _codeEditorsExtensionContribution
          ),
          contribute(
            codeEditorsExtensionFacet,
            () => _codeEditorsExtensionContribution2
          ),
        ],
      ])
      const editor = requireSuccess(
        registry.required(editorsService).openEditor(src, '')
      )
      expect(
        codeSurface(registry.required(editorsService), editor).state.tabSize
      ).toBe(2)
      expect(
        codeSurface(registry.required(editorsService), editor).state.readOnly
      ).toBe(isKcl)
    }
  )
  it('reconfigures live contributions without losing edits, selection or history', async () => {
    const slot = createSlot([], Symbol())
    const readOnly = (matches: '.kcl' | '.md' | '*') => {
      const _codeEditorsExtensionContribution3: InputOf<
        typeof codeEditorsExtensionFacet
      > = {
        id: 'read-only',
        matches,
        extensions: EditorState.readOnly.of(true),
      }
      return [
        contribute(
          codeEditorsExtensionFacet,
          () => _codeEditorsExtensionContribution3
        ),
      ]
    }
    await registry.configure([
      editorsExtension,
      markdownExtension,
      defineFactory({
        ...slot,
        create: () => ({
          items: [],
        }),
      }),
    ])
    const service = registry.required(editorsService)
    const first = requireSuccess(service.openEditor('/main.kcl', ''))
    const second = requireSuccess(service.openEditor('/main.kcl', ''))
    const markdown = requireSuccess(
      service.openEditor('cloud:project/notes.md', '')
    )
    const view = codeSurface(registry.required(editorsService), first)
    view.dispatch({
      changes: {
        from: 0,
        insert: 'hello',
      },
      selection: {
        anchor: 3,
      },
    })
    await Promise.resolve()
    const dispatch = vi.spyOn(view, 'dispatch')
    await registry.replace(slot, [readOnly('.md')])
    expect(
      codeSurface(registry.required(editorsService), markdown).state.readOnly
    ).toBe(true)
    expect(view.state.readOnly).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
    await registry.replace(slot, [readOnly('.kcl')])
    expect(
      codeSurface(registry.required(editorsService), markdown).state.readOnly
    ).toBe(false)
    expect(view.state.readOnly).toBe(true)
    expect(
      codeSurface(registry.required(editorsService), second).state.readOnly
    ).toBe(true)
    expect(
      codeSurface(
        registry.required(editorsService),
        second
      ).state.doc.toString()
    ).toBe('')
    expect(service.editors.value[0]).toBe(first)
    expect(codeSurface(registry.required(editorsService), first)).toBe(view)
    expect(view.state.doc.toString()).toBe('hello')
    expect(view.state.selection.main.anchor).toBe(3)
    await registry.replace(slot, [readOnly('*')])
    expect(
      codeSurface(registry.required(editorsService), markdown).state.readOnly
    ).toBe(true)
    await registry.replace(slot, [])
    expect(
      codeSurface(registry.required(editorsService), markdown).state.readOnly
    ).toBe(false)
    expect(view.state.readOnly).toBe(false)
    expect(first.undo()).toBe(true)
    expect(view.state.doc.toString()).toBe('')
  })
  it('undoes consecutive keystrokes separately from a KCL rename', () => {
    const service = registry.required(editorsService)
    const original = 'width = 3\nanswer = width + 2'
    const renamed = 'breadth = 3\nanswer = breadth + 2'
    const editor = requireSuccess(service.openEditor('/main.kcl', original))
    const view = codeSurface(service, editor)
    view.dispatch({
      changes: { from: 0, to: original.length, insert: renamed },
      userEvent: 'rename',
      annotations: Transaction.time.of(1000),
    })
    for (const from of [0, 1]) {
      view.dispatch({
        changes: { from, insert: '/' },
        userEvent: 'input.type',
        annotations: Transaction.time.of(1001 + from),
      })
    }
    expect(editor.contents.peek()).toBe(`//${renamed}`)
    expect(editor.undo()).toBe(true)
    expect(editor.contents.peek()).toBe(renamed)
    expect(editor.undo()).toBe(true)
    expect(editor.contents.peek()).toBe(original)
  })
  it('names a new buffer without replacing its document, history, or explicitly selected Code surface', async () => {
    const service = registry.required(editorsService)
    const editor = requireSuccess(service.createEditor())
    requireSuccess(service.createAreaGroup(editor, 'editors.code'))
    const view = codeSurface(registry.required(editorsService), editor)
    expect(editor.src.value).toBeUndefined()
    expect(editor.classification.value).toBeUndefined()
    expect(
      service.areaState(presentation(registry.required(editorsService), editor))
        .value.selected?.id
    ).toBe('editors.code')
    view.dispatch({
      changes: {
        from: 0,
        insert: '# New buffer',
      },
      selection: {
        anchor: 3,
      },
    })
    service.setSource(editor.id, '/new.MD')
    expect(editor.src.value).toBe('/new.MD')
    expect(editor.classification.value).toEqual({
      languageId: 'markdown',
      mediaType: 'text/markdown',
    })
    expect(view.state.facet(language)?.name).toBe('markdown')
    expect(codeSurface(registry.required(editorsService), editor)).toBe(view)
    expect(view.state.selection.main.anchor).toBe(3)
    expect(readFile).not.toHaveBeenCalled()
    expect(editor.undo()).toBe(true)
    expect(editor.contents.value).toBe('')
  })
  it('reclassifies renamed sources and preserves the view, contents, and history', () => {
    const service = registry.required(editorsService)
    const editor = requireSuccess(service.openEditor('/notes.MD', '# Heading'))
    const instance = requireSuccess(
      service.createAreaGroup(editor, 'editors.code')
    )
    const view = instance.codeView.peek()!
    expect(view.state.facet(language)?.name).toBe('markdown')
    const sources: (string | undefined)[] = []
    const languages: (string | undefined)[] = []
    const stopSource = editor.src.subscribe((src) => sources.push(src))
    const stopLanguage = editor.classification.subscribe((value) =>
      languages.push(value?.languageId)
    )
    view.dispatch({
      changes: {
        from: 0,
        insert: 'prefix ',
      },
      selection: {
        anchor: 3,
      },
    })
    service.setSource(editor.id, '/parts/model.KCL')
    expect(editor.src.value).toBe('/parts/model.KCL')
    expect(editor.classification.value).toEqual({
      languageId: 'kcl',
    })
    expect(view.state.facet(language)?.name).toBe('kcl')
    expect(instance.codeView.peek()).toBe(view)
    expect(view.state.doc.toString()).toBe('prefix # Heading')
    expect(view.state.selection.main.anchor).toBe(3)
    service.setSource(editor.id, '/moved/model.kcl')
    expect(sources).toEqual([
      '/notes.MD',
      '/parts/model.KCL',
      '/moved/model.kcl',
    ])
    expect(languages).toContain('markdown')
    expect(languages.at(-1)).toBe('kcl')
    expect(editor.undo()).toBe(true)
    expect(view.state.doc.toString()).toBe('# Heading')
    service.setSource(editor.id, '/README')
    expect(editor.classification.value).toBeUndefined()
    service.closeEditor(editor.id)
    service.setSource(editor.id, '/closed.md')
    expect(editor.src.value).toBe('/README')
    stopSource()
    stopLanguage()
  })
  it('destroys closed views and stops updating them on registry changes', async () => {
    const slot = createSlot([], Symbol())
    await registry.configure([
      editorsExtension,
      markdownExtension,
      defineFactory({
        ...slot,
        create: () => ({
          items: [],
        }),
      }),
    ])
    const service = registry.required(editorsService)
    const closed = requireSuccess(service.openEditor('/main.kcl', ''))
    const open = requireSuccess(service.openEditor('/main.kcl', ''))
    const closedDestroy = vi.spyOn(
      codeSurface(registry.required(editorsService), closed),
      'destroy'
    )
    const openDestroy = vi.spyOn(
      codeSurface(registry.required(editorsService), open),
      'destroy'
    )
    const closedDispatch = vi.spyOn(
      codeSurface(registry.required(editorsService), closed),
      'dispatch'
    )
    service.closeEditor(closed.id)
    service.closeEditor(closed.id)
    expect(closedDestroy).toHaveBeenCalledOnce()
    const _codeEditorsExtensionContribution4: InputOf<
      typeof codeEditorsExtensionFacet
    > = {
      id: 'common.tab-size',
      matches: '*',
      extensions: EditorState.tabSize.of(2),
    }
    await registry.replace(slot, [
      [
        contribute(
          codeEditorsExtensionFacet,
          () => _codeEditorsExtensionContribution4
        ),
      ],
    ])
    expect(closedDispatch).not.toHaveBeenCalled()
    expect(
      codeSurface(registry.required(editorsService), open).state.tabSize
    ).toBe(2)
    await registry.dispose()
    expect(closedDestroy).toHaveBeenCalledOnce()
    expect(openDestroy).toHaveBeenCalledOnce()
    expect(service.editors.value).toEqual([])
  })
  it('updates a registered capability when its contributed signal changes', async () => {
    const capability = signal<CodeEditorExtension>({
      id: 'tab-size',
      matches: '.kcl',
      extensions: EditorState.tabSize.of(2),
    })
    await registry.configure([
      editorsExtension,
      kclExtension,
      markdownExtension,
      [contribute(codeEditorsExtensionFacet, () => capability.value)],
    ])
    const editor = requireSuccess(
      registry.required(editorsService).openEditor('/main.kcl', '')
    )
    expect(
      codeSurface(registry.required(editorsService), editor).state.tabSize
    ).toBe(2)
    capability.value = {
      ...capability.value,
      extensions: EditorState.tabSize.of(6),
    }
    expect(
      codeSurface(registry.required(editorsService), editor).state.tabSize
    ).toBe(6)
    capability.value = {
      ...capability.value,
      matches: '.md',
    }
    expect(
      codeSurface(registry.required(editorsService), editor).state.tabSize
    ).toBe(4) // this is the default value from CodeMirror, tabSize of 4
  })
  it('returns errors for creation after an editor or its service closes', async () => {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(editors.createEditor())
    editors.closeEditor(editor.id)
    expect(editors.createAreaGroup(editor)).toBeInstanceOf(Error)
    expect(editors.areaGroups.peek()).toHaveLength(0)
    await registry.dispose()
    expect(editors.createEditor()).toBeInstanceOf(Error)
    expect(editors.editors.peek()).toHaveLength(0)
  })
  it('keeps edits and other capabilities working when a newly matching capability fails', async () => {
    const failure = new Error('Capability initialization failed')
    const release = vi.fn()
    const startHealthy = vi.fn()
    const releaseHealthy = vi.fn()
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const _editorCapabilityContribution: InputOf<
        typeof editorCapabilityFacet
      > = {
        id: 'broken',
        matches: ({ contents }) => contents.startsWith('activate'),
        setup: ({ onDispose }) => {
          onDispose(release)
          throw failure
        },
      }
      const _editorCapabilityContribution2: InputOf<
        typeof editorCapabilityFacet
      > = {
        id: 'healthy',
        matches: ({ contents }) => contents.startsWith('activate'),
        setup: ({ onDispose }) => {
          startHealthy()
          onDispose(releaseHealthy)
        },
      }
      await registry.configure([
        editorsExtension,
        [
          contribute(
            editorCapabilityFacet,
            () => _editorCapabilityContribution
          ),
          contribute(
            editorCapabilityFacet,
            () => _editorCapabilityContribution2
          ),
        ],
      ])
      const editors = registry.required(editorsService)
      const editor = requireSuccess(editors.createEditor())
      expect(() =>
        editor.dispatch({
          changes: {
            from: 0,
            insert: 'activate',
          },
        })
      ).not.toThrow()
      expect(editor.contents.peek()).toBe('activate')
      expect(release).toHaveBeenCalledOnce()
      expect(report).toHaveBeenCalledWith(failure)
      expect(startHealthy).toHaveBeenCalledOnce()
      editor.dispatch({
        changes: {
          from: 8,
          insert: ' again',
        },
      })
      expect(report).toHaveBeenCalledTimes(1)
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: '',
        },
      })
      editor.dispatch({
        changes: {
          from: 0,
          insert: 'activate',
        },
      })
      expect(report).toHaveBeenCalledTimes(2)
      editors.closeEditor(editor.id)
      expect(release).toHaveBeenCalledTimes(2)
      expect(releaseHealthy).toHaveBeenCalledTimes(2)
    } finally {
      report.mockRestore()
    }
  })
  it('keeps an editor open when initial capability setup returns an error', async () => {
    const failure = new Error('Capability initialization failed')
    const release = vi.fn()
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const _editorCapabilityContribution3: InputOf<
        typeof editorCapabilityFacet
      > = {
        id: 'broken',
        matches: '*',
        setup: ({ onDispose }) => {
          onDispose(release)
          return failure
        },
      }
      await registry.configure([
        editorsExtension,
        [
          contribute(
            editorCapabilityFacet,
            () => _editorCapabilityContribution3
          ),
        ],
      ])
      const editors = registry.required(editorsService)
      const editor = requireSuccess(editors.createEditor())
      expect(editors.editors.peek()).toContain(editor)
      expect(report).toHaveBeenCalledWith(failure)
      expect(release).toHaveBeenCalledOnce()
      editors.closeEditor(editor.id)
      expect(release).toHaveBeenCalledOnce()
    } finally {
      report.mockRestore()
    }
  })
})
