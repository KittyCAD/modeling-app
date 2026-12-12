import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { factory } from 'plankton'
import fsZds from '@src/lib/fs-zds'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { observations as editorInputs } from '@src/lib/editors/registry/contract'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { observations as fileInputs } from '@src/registry/contracts/fileOperations'
import { isErr, trap, reportRejection } from '@src/lib/trap'

export interface ProjectDocumentLinks {
  open: (
    path: string,
    mode: string,
    signal?: AbortSignal
  ) => Promise<EditorViewInstance | Error>
  follow: (src: string | undefined, href: string) => boolean
}

export function resolveProjectTextLink(
  src: string | undefined,
  href: string,
  files: readonly { path: string }[]
) {
  if (!src || /^(?:[a-z][a-z\d+.-]*:|\/|\\|#|\?)/i.test(href)) {
    return undefined
  }
  let relative: string
  try {
    relative = decodeURIComponent(href)
  } catch {
    return undefined
  }
  if (!/\.(?:md|json|kcl)$/i.test(relative)) {
    return undefined
  }
  const path = fsZds.join(fsZds.dirname(src), relative)
  return files.some((file) => file.path === path) ? path : undefined
}

export const projectDocumentLinks = factory({
  dependencies: {
    editors: editorInputs,
    projects: projectInputs,
    files: fileInputs,
  },
  create: ({ editors, projects, files }) => {
    const sessions = () => projects.projectSessionService.current.peek()
    async function open(path: string, mode: string, signal?: AbortSignal) {
      const service = editors.editorsService.current.peek()
      if (!service) {
        return new Error('The editor is unavailable.')
      }
      const editor = await loadProjectEditor(
        path,
        service,
        sessions,
        () => files.fileOperationsService.required(),
        { reuseExisting: true, signal }
      )
      if (isErr(editor)) {
        return editor
      }
      if (signal?.aborted) {
        return new Error('Opening the document was cancelled.')
      }
      return service.createView(editor, mode)
    }
    // Only project-owned text files are handled here. External links retain the usual Markdown behavior.
    function follow(src: string | undefined, href: string) {
      const path = resolveProjectTextLink(
        src,
        href,
        sessions()?.listFiles() ?? []
      )
      if (!path) return false
      const mode = path.toLowerCase().endsWith('.md')
        ? 'markdown.preview'
        : 'editors.code'
      void open(path, mode)
        .then((result) => {
          trap(result)
        })
        .catch(reportRejection)
      return true
    }
    return { exports: { open, follow } satisfies ProjectDocumentLinks }
  },
})
