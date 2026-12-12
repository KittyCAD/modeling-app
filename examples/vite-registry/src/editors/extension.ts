import { effect } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import type { FileOperations, FileResource } from '../file-system/contract.ts'
import type { AuthService } from '../auth/contract.ts'
import { contribute, factory } from '../core/architecture.ts'
import { downloadFile } from '../ui/download.ts'
import { menuButton } from '../layout/menu.ts'
import { layoutIcon } from '../layout/icons.ts'
import { workspace } from '../workspace/contract.ts'
import type { createEditorBuffer } from './buffer.ts'
import type { CodeEditorExtension, EditorCapability, EditorLanguage } from './contract.ts'
import './style.css'

export function createCodeEditorExtension(
  auth: AuthService,
  operations: () => FileOperations,
  contributions: () => {
    languages: ReadonlySignal<readonly EditorLanguage[]>
    capabilities: ReadonlySignal<readonly EditorCapability[]>
    extensions: ReadonlySignal<readonly CodeEditorExtension[]>
  },
  report: (error: unknown) => void,
) {
  return factory({
    create() {
      const buffers = new Map<FileResource['fs'], Map<string, {
        origin: FileResource['origin']
        controller: AbortController
        value: Promise<ReturnType<typeof createEditorBuffer>>
      }>>()
      function open(file: FileResource) {
        let files = buffers.get(file.fs)
        if (!files) buffers.set(file.fs, files = new Map())
        const entries = files
        const id = file.path.join('/')
        const existing = entries.get(id)
        if (existing) return existing.value
        const controller = new AbortController()
        const value = Promise.all([operations().readText(file, [], controller.signal), import('./buffer.ts')])
          .then(([contents, { createEditorBuffer }]) => {
            controller.signal.throwIfAborted()
            if (contents.includes('\0')) throw new Error('This file does not contain editable text.')
            const { languages, capabilities } = contributions()
            return createEditorBuffer(file, contents, languages, capabilities, report)
          }).catch((error) => {
            if (entries.get(id)?.controller === controller) entries.delete(id)
            throw error
          })
        entries.set(id, { origin: file.origin, controller, value })
        return value
      }

      function release(cloudOnly: boolean) {
        for (const [backing, files] of buffers) {
          for (const [id, entry] of files) {
            if (cloudOnly && entry.origin !== 'zoo-cloud') continue
            files.delete(id)
            entry.controller.abort()
            void entry.value.then((buffer) => buffer.dispose(), () => {})
          }
          if (!files.size) buffers.delete(backing)
        }
      }
      const stop = effect(() => {
        if (auth.state.value.status === 'signed-out') release(true)
      })

      return {
        exports: undefined,
        items: [contribute(workspace.areaTypes, {
          id: 'code-editor', label: 'Code editor', scope: 'file', icon: layoutIcon('file'),
          mount(host, { binding }) {
            if (binding.scope !== 'file') return
            const panel = document.createElement('section')
            panel.className = 'code-area'
            const toolbar = document.createElement('div')
            toolbar.className = 'code-area-toolbar'
            const name = document.createElement('strong')
            name.textContent = binding.resource.name
            const status = document.createElement('span')
            status.setAttribute('role', 'status')
            status.textContent = 'Loading file…'
            const actions = document.createElement('div')
            actions.className = 'code-area-actions'
            toolbar.append(name, status, actions)
            const editor = document.createElement('div')
            editor.className = 'code-area-surface'
            panel.append(toolbar, editor)
            host.append(panel)
            let disposed = false
            let clean: (() => void) | undefined
            void Promise.all([open(binding.resource), import('./surface.ts')]).then(([buffer, { mountCodeSurface }]) => {
              if (!disposed && !buffer.editor.signal.aborted) {
                const download = () => downloadFile(binding.resource.name, new Blob([buffer.documentText()], { type: 'text/plain;charset=utf-8' }))
                const save = () => {
                  if (buffer.save) {
                    void buffer.save().catch((error) => {
                      if (!disposed) status.textContent = error instanceof Error ? error.message : String(error)
                    })
                  } else download()
                }
                const copy = menuButton('Download copy', download)
                const saveButton = menuButton('Save', save)
                if (buffer.save) actions.append(saveButton)
                actions.append(copy)
                const stopActions = effect(() => {
                  saveButton.disabled = buffer.saving.value || !buffer.dirty.value
                })
                const detachSurface = mountCodeSurface(editor, status, buffer, contributions().extensions, report, save)
                clean = () => { stopActions(); detachSurface() }
              }
            }).catch((error) => {
              if (!disposed) status.textContent = error instanceof Error ? error.message : String(error)
            })
            return () => { disposed = true; clean?.() }
          },
        }), contribute(workspace.editorBuffers, { open: async (file) => (await open(file)).editor })],
        dispose() { stop(); release(false) },
      }
    },
  })
}
