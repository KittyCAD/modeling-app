import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { Editor } from '@src/lib/editors/registry/contract'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import {
  projectSessionService,
  type ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  fileOperationsService,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'
import { inputs, observeService } from '@src/registry/inputs'

export const projectMarkdownFileInputs = inputs({
  projects: observeService(projectSessionService),
  operations: observeService(fileOperationsService),
})

const context = createContext<
  | {
      source: string
      read: (reference: string) => Promise<Uint8Array | undefined>
    }
  | undefined
>(undefined)

export function ProjectMarkdownFiles({
  editor,
  services,
  children,
}: {
  editor: Editor
  services: {
    projects: { current: ReadonlySignal<ProjectSessionService | undefined> }
    operations: {
      current: ReadonlySignal<
        Pick<FileOperationsRegistryService, 'stat'> | undefined
      >
    }
  }
  children: ReactNode
}) {
  useSignals()
  const session = services.projects.current.value?.currentSession.value
  const operations = services.operations.current.value
  const source = editor.src.value
  const root = session?.project.value.contents.path
  const files = useMemo(() => {
    const paths = { relative: fsZds.relative, sep: fsZds.sep }
    if (
      !source ||
      !root ||
      !operations ||
      !session ||
      !getContainedRelativePath(paths, root, source)
    )
      return undefined
    return {
      source,
      read: async (reference: string) => {
        try {
          const name = decodeURIComponent(reference.split(/[?#]/, 1)[0])
          if (
            !name ||
            /[\\\0]/.test(name) ||
            name.startsWith('/') ||
            /^[a-z][a-z\d+.-]*:/i.test(name) ||
            session.signal.aborted
          )
            return undefined
          const absolute = fsZds.resolve(fsZds.dirname(source), name)
          const relative = getContainedRelativePath(paths, root, absolute)
          if (!relative) return undefined
          await assertProjectPathWithoutSymlinks(operations, root, absolute)
          if (session.signal.aborted) return undefined
          const bytes = await session.files.readBytes(relative)
          return session.signal.aborted ? undefined : bytes
        } catch {
          // A missing or unreadable attachment should still leave the document usable.
          return undefined
        }
      },
    }
  }, [operations, root, session, source])

  return <context.Provider value={files}>{children}</context.Provider>
}

export function useProjectMarkdownFiles() {
  return useContext(context)
}
