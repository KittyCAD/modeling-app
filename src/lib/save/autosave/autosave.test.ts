import { Registry, contribute, provide, slot } from 'plankton'
import { signal, type Signal } from '@preact/signals-core'
import { EditorState } from '@codemirror/state'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  editorReadOnlyPoliciesFacet,
  type Editor,
} from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import savingExtension from '@src/lib/save/registry'
import {
  editorAutosavePoliciesFacet,
  editorSaveService,
} from '@src/lib/save/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { Setting } from '@src/lib/settings/Setting'
import { hiddenOnPlatform } from '@src/lib/settings/settingsUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsService,
  settingsFacet,
  type SettingsRegistryService,
} from '@src/registry/contracts/settings'
const extra = slot()
const policies = slot()
let registry: Registry
let settings: ReturnType<typeof createSettings>
let currentSettings: Signal<typeof settings>
const required = signal(false)
const readOnly = signal(false)
const writeFile = vi.fn<typeof testFileOperations.writeFile>()
beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})
beforeEach(async () => {
  vi.useFakeTimers()
  required.value = false
  readOnly.value = false
  writeFile.mockReset().mockResolvedValue(undefined)
  registry = new Registry()
  await registry.configure([
    editorsExtension,
    savingExtension,
    extra,
    policies,
    [
      provide(fileOperationsService, {
        ...testFileOperations,
        writeFile,
      }),
      contribute(editorAutosavePoliciesFacet, () => ({
        id: 'test.autosave',
        matches: '*' as const,
        required,
      })),
      contribute(editorReadOnlyPoliciesFacet, () => ({
        id: 'test.read-only',
        matches: '*' as const,
        readOnly,
      })),
    ],
  ])
  settings = createSettings(registry.get(settingsFacet))
  settings.textEditor.autosave.user = false
  currentSettings = signal(settings)
  await registry.replace(extra, [
    [
      provide(settingsService, {
        current: currentSettings,
      } as unknown as SettingsRegistryService),
    ],
  ])
})
afterEach(async () => {
  await registry.dispose()
  vi.useRealTimers()
})
const open = (src: string | undefined = '/project/main.kcl') =>
  requireSuccess(registry.required(editorsService).openEditor(src, 'original'))
const change = (editor: Editor, contents: string) =>
  editor.dispatch({
    changes: {
      from: 0,
      to: editor.state.doc.length,
      insert: contents,
    },
  })
it('lets a required autosave policy override the disabled user preference after inactivity', async () => {
  const editor = open()
  change(editor, 'local edit')
  await vi.advanceTimersByTimeAsync(2000)
  expect(writeFile).not.toHaveBeenCalled()
  required.value = true
  await vi.advanceTimersByTimeAsync(1499)
  expect(writeFile).not.toHaveBeenCalled()
  change(editor, 'latest edit')
  await vi.advanceTimersByTimeAsync(1499)
  expect(writeFile).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(writeFile).toHaveBeenCalledExactlyOnceWith(
    '/project/main.kcl',
    'latest edit'
  )
  expect(registry.required(editorSaveService).state(editor).peek().dirty).toBe(
    false
  )
})
it.each([
  'exit',
  'undo',
  'another buffer',
  'closed buffer',
  'locked',
  'adopted',
  'rename elsewhere',
  'refresh during write',
])(
  'saves restored text after a pending write without overwriting a newer edit (%s)',
  async (action) => {
    required.value = true
    const editor = open()
    const unrelated =
      action === 'rename elsewhere' ? open('/project/other.kcl') : undefined
    const saving = registry.required(editorSaveService)
    const pending = Promise.withResolvers<undefined>()
    writeFile.mockReturnValueOnce(pending.promise)
    change(editor, 'sketch')
    await vi.advanceTimersByTimeAsync(1500)

    if (action === 'undo') editor.undo()
    else change(editor, 'original')
    expect(saving.state(editor).peek()).toMatchObject({
      dirty: false,
      saving: true,
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(writeFile).toHaveBeenCalledTimes(1)
    if (action === 'refresh during write') saving.adopt(editor, 'remote')
    pending.resolve(undefined)
    await vi.advanceTimersByTimeAsync(100)

    if (action === 'locked' || action === 'adopted') {
      const hold = Promise.withResolvers<undefined>()
      const mutation = saving.withSourceLock(
        ['/project/main.kcl'],
        () => hold.promise
      )
      await vi.advanceTimersByTimeAsync(2000)
      expect(writeFile).toHaveBeenCalledTimes(1)
      if (action === 'adopted') saving.adopt(editor, 'remote')
      hold.resolve(undefined)
      await mutation
    }
    if (unrelated)
      registry
        .required(editorsService)
        .setSource(unrelated.id, '/project/renamed.kcl')
    const peer = action.endsWith('buffer')
    if (peer) {
      const other = open()
      change(other, 'newer')
      const write = Promise.withResolvers<undefined>()
      writeFile.mockReturnValueOnce(write.promise)
      const next = saving.save(other)
      await vi.advanceTimersByTimeAsync(50)
      if (action === 'closed buffer')
        registry.required(editorsService).closeEditor(other.id)
      write.resolve(undefined)
      await next
    }
    await vi.advanceTimersByTimeAsync(3000)
    if (action === 'adopted' || action === 'refresh during write') {
      expect(writeFile).toHaveBeenCalledTimes(1)
      return
    }
    expect(writeFile).toHaveBeenCalledTimes(2)
    expect(writeFile).toHaveBeenLastCalledWith(
      '/project/main.kcl',
      peer ? 'newer' : 'original'
    )
    expect(saving.state(editor).peek().dirty).toBe(peer)
  }
)
it('shares one autosave across views and cancels it when the document closes', async () => {
  required.value = true
  const editors = registry.required(editorsService)
  const editor = open()
  requireSuccess(editors.createAreaGroup(editor))
  requireSuccess(editors.createAreaGroup(editor))
  change(editor, 'shared edit')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledTimes(1)
  change(editor, 'closed edit')
  editors.closeEditor(editor.id)
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledTimes(1)
})
it('blocks document and Code edits while read-only, then saves the pending edit when the restriction is lifted', async () => {
  required.value = true
  const editor = open()
  const code = codeSurface(registry.required(editorsService), editor)
  change(editor, 'pending edit')
  readOnly.value = true
  await vi.advanceTimersByTimeAsync(2000)
  expect(code.state.facet(EditorState.readOnly)).toBe(true)
  change(editor, 'blocked document edit')
  code.dispatch({
    changes: {
      from: 0,
      insert: 'blocked Code edit',
    },
  })
  expect(editor.undo()).toBe(false)
  expect(editor.contents.peek()).toBe('pending edit')
  expect(code.state.doc.toString()).toBe('pending edit')
  expect(writeFile).not.toHaveBeenCalled()
  readOnly.value = false
  await vi.advanceTimersByTimeAsync(1500)
  expect(code.state.facet(EditorState.readOnly)).toBe(false)
  expect(writeFile).toHaveBeenCalledExactlyOnceWith(
    '/project/main.kcl',
    'pending edit'
  )
  change(editor, 'editable again')
  expect(editor.contents.peek()).toBe('editable again')
})
it('requires autosave while any matching policy requires it', async () => {
  const anotherRequired = signal(true)
  await registry.replace(policies, [
    [
      contribute(editorAutosavePoliciesFacet, () => ({
        id: 'test.another-autosave',
        matches: '.kcl' as const,
        required: anotherRequired,
      })),
      contribute(editorAutosavePoliciesFacet, () => ({
        id: 'test.markdown-autosave',
        matches: '.md' as const,
        required: signal(true),
      })),
    ],
  ])
  const editor = open()
  required.value = true
  change(editor, 'required by both')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenLastCalledWith(
    editor.src.peek(),
    'required by both'
  )
  required.value = false
  change(editor, 'still required')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenLastCalledWith(
    editor.src.peek(),
    'still required'
  )
  anotherRequired.value = false
  change(editor, 'autosave disabled')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledTimes(2)
  expect(registry.required(editorSaveService).state(editor).peek().dirty).toBe(
    true
  )
})
it('allows editing only after every matching read-only policy is lifted', async () => {
  const anotherReadOnly = signal(true)
  await registry.replace(policies, [
    [
      contribute(editorReadOnlyPoliciesFacet, () => ({
        id: 'test.another-read-only',
        matches: '.kcl' as const,
        readOnly: anotherReadOnly,
      })),
      contribute(editorReadOnlyPoliciesFacet, () => ({
        id: 'test.markdown-read-only',
        matches: '.md' as const,
        readOnly: signal(true),
      })),
    ],
  ])
  const editor = open()
  readOnly.value = true
  change(editor, 'blocked by both')
  expect(editor.contents.peek()).toBe('original')
  readOnly.value = false
  change(editor, 'still blocked')
  expect(editor.readOnly.peek()).toBe(true)
  expect(editor.contents.peek()).toBe('original')
  anotherReadOnly.value = false
  change(editor, 'editable again')
  expect(editor.readOnly.peek()).toBe(false)
  expect(editor.contents.peek()).toBe('editable again')
})
it('does not autosave unnamed buffers', async () => {
  required.value = true
  const editor = requireSuccess(
    registry.required(editorsService).openEditor(undefined, 'draft')
  )
  change(editor, 'unfinished draft')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).not.toHaveBeenCalled()
})
it('saves on the original deadline while sketch grid settings change', async () => {
  settings.textEditor.autosave.user = true
  const editor = open()
  change(editor, 'sketch001 = sketch(on = XY) {}')

  await vi.advanceTimersByTimeAsync(1000)
  settings.modeling.showSketchGrid.user =
    !settings.modeling.showSketchGrid.current
  currentSettings.value = { ...settings }
  await vi.advanceTimersByTimeAsync(500)

  expect(writeFile).toHaveBeenCalledExactlyOnceWith(
    '/project/main.kcl',
    'sketch001 = sketch(on = XY) {}'
  )
})
it('reacts to the user Autosave setting without reopening the buffer', async () => {
  const editor = open()
  change(editor, 'local work')
  settings.textEditor.autosave.user = true
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledExactlyOnceWith(
    '/project/main.kcl',
    'local work'
  )
  change(editor, 'manual work')
  settings.textEditor.autosave.user = false
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledTimes(1)
})
it('automatically saves local documents by default', async () => {
  settings.textEditor.autosave.user = undefined
  const editor = open()
  change(editor, 'default autosave')
  await vi.advanceTimersByTimeAsync(1500)
  expect(writeFile).toHaveBeenCalledExactlyOnceWith(
    '/project/main.kcl',
    'default autosave'
  )
})
it('shows Autosave without a feature grant', () => {
  const autosave = settings.textEditor.autosave as Setting<unknown>
  expect(hiddenOnPlatform(autosave, false, () => false)).toBe(false)
})
