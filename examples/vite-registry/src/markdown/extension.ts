import { contribute, factory } from '../core/architecture.ts'
import type { Editor } from '../editors/contract.ts'
import type { FileOperations, FileResource } from '../file-system/contract.ts'
import { fileInFolder } from '../file-system/extension.ts'
import { layoutIcon } from '../layout/icons.ts'
import type { ResourceWorkspaceService } from '../resource-workspaces/contract.ts'
import { workspace } from '../workspace/contract.ts'
import './style.css'

export function createMarkdownExtension(
  openEditor: (file: FileResource) => Promise<Editor>,
  operations: () => FileOperations,
  resources: ResourceWorkspaceService,
) {
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.fileWorkspaces, {
          id: 'markdown', label: 'Markdown', matches: '.md', priority: 10,
          layout: {
            kind: 'split', id: 'markdown-layout', orientation: 'horizontal', ratio: .5,
            first: { kind: 'area', id: 'markdown-editor', areaType: 'code-editor' },
            second: { kind: 'area', id: 'markdown-preview', areaType: 'markdown-preview' },
          },
        }),
        contribute(workspace.areaTypes, {
          id: 'markdown-preview', label: 'Markdown preview', scope: 'file', icon: layoutIcon('file'),
          matches: (binding) => binding.scope === 'file' && binding.resource.name.toLowerCase().endsWith('.md'),
          mount(host, { binding }) {
            if (binding.scope !== 'file') return
            const file = binding.resource
            const container = document.createElement('div')
            container.className = 'markdown-preview'
            const article = document.createElement('article')
            article.setAttribute('aria-label', 'Markdown preview')
            const notice = document.createElement('p')
            notice.className = 'markdown-notice'
            notice.setAttribute('role', 'status')
            notice.textContent = 'Loading Markdown…'
            container.append(article, notice)
            host.append(container)
            const lifetime = new AbortController()
            let unmount: (() => void) | undefined
            void Promise.all([openEditor(file), import('./preview.ts')]).then(([editor, { mountMarkdownPreview }]) => {
              if (lifetime.signal.aborted || editor.signal.aborted) return
              notice.textContent = ''
              unmount = mountMarkdownPreview(article, notice, file, editor, async (path) => {
                if (!file.folder) return
                const folder = file.folder
                await resources.openFrom(async (signal) => {
                  const ops = operations()
                  const entries = await ops.list(folder, path.slice(0, -1), signal)
                  if (!entries.some(({ kind, name }) => kind === 'file' && name === path.at(-1))) {
                    throw new Error('This linked file could not be found.')
                  }
                  return fileInFolder(ops, folder, path)
                })
              })
            }).catch((error) => {
              if (!lifetime.signal.aborted) notice.textContent = error instanceof Error ? error.message : String(error)
            })
            return () => { lifetime.abort(); unmount?.() }
          },
        }),
      ],
    }),
  })
}
