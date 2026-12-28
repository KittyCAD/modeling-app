import { useCallback, useMemo, useId, useEffect, useState } from 'react'
import { removeDragPreviewElement, setDragPreview } from '@src/lib/dragPreview'
import { getCatalogProjectDisplayName } from '@src/lib/projectLibraries/catalog'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type {
  ProjectCardDragProps,
  ProjectLibraryDragController,
  ProjectLibraryDropTargetProps,
} from '@src/routes/HomeProjectCards'

const HOME_PROJECT_CARD_DRAG_MIME = 'application/x-zoo-home-project'
interface HomeProjectCardDragData {
  projectId: string
}
function writeHomeProjectCardDragData(
  dataTransfer: DataTransfer,
  project: ProjectCatalogEntry
) {
  dataTransfer.clearData()
  dataTransfer.effectAllowed = 'copy'
  dataTransfer.setData(
    HOME_PROJECT_CARD_DRAG_MIME,
    JSON.stringify({
      projectId: project.id,
    } satisfies HomeProjectCardDragData)
  )
  dataTransfer.setData('text/plain', getCatalogProjectDisplayName(project))
}
function readHomeProjectCardDragData(
  dataTransfer: DataTransfer
): HomeProjectCardDragData | undefined {
  const serialized = dataTransfer.getData(HOME_PROJECT_CARD_DRAG_MIME)
  if (!serialized) {
    return undefined
  }
  try {
    const data = JSON.parse(serialized) as Partial<HomeProjectCardDragData>
    return typeof data.projectId === 'string'
      ? {
          projectId: data.projectId,
        }
      : undefined
  } catch {
    return undefined
  }
}
interface UseProjectLibraryDragOptions {
  projects: ProjectCatalogEntry[]
  projectActions: Pick<
    LibraryProjectOperations,
    'canDuplicateToLibrary' | 'getDuplicateToLibraryTargets'
  >
  onDuplicateToLibrary: (
    project: ProjectCatalogEntry,
    libraryId: string
  ) => void
  onImportToLibrary: (transfer: DataTransfer, libraryId: string) => void
  canImportToLibrary: (library: ProjectLibrary) => boolean
}
export function useProjectLibraryDrag({
  projects,
  projectActions,
  onDuplicateToLibrary,
  onImportToLibrary,
  canImportToLibrary,
}: UseProjectLibraryDragOptions): ProjectLibraryDragController {
  const dragPreviewId = useId()
  const [draggedProjectId, setDraggedProjectId] = useState<string>()
  const [dragOverLibraryId, setDragOverLibraryId] = useState<string>()
  const draggedProject = useMemo(
    () =>
      draggedProjectId
        ? projects.find((project) => project.id === draggedProjectId)
        : undefined,
    [draggedProjectId, projects]
  )
  const finishProjectDrag = useCallback(() => {
    removeDragPreviewElement(dragPreviewId)
    setDraggedProjectId(undefined)
    setDragOverLibraryId(undefined)
  }, [dragPreviewId])
  const canDuplicateProjectToLibrary = useCallback(
    (project: ProjectCatalogEntry | undefined, library: ProjectLibrary) =>
      Boolean(
        project &&
          projectActions
            .getDuplicateToLibraryTargets(project)
            .some((target) => target.library.id === library.id)
      ),
    [projectActions]
  )
  const canDropOnLibrary = useCallback(
    (library: ProjectLibrary) =>
      canDuplicateProjectToLibrary(draggedProject, library),
    [canDuplicateProjectToLibrary, draggedProject]
  )
  const getProjectCardDragProps = useCallback(
    (project: ProjectCatalogEntry): ProjectCardDragProps => {
      if (!projectActions.canDuplicateToLibrary(project)) {
        return {
          draggable: false,
        }
      }
      return {
        draggable: true,
        onDragStart: (event) => {
          if (!projectActions.canDuplicateToLibrary(project)) {
            event.preventDefault()
            return
          }
          const projectDisplayName = getCatalogProjectDisplayName(project)
          writeHomeProjectCardDragData(event.dataTransfer, project)
          setDragPreview(event.dataTransfer, {
            id: dragPreviewId,
            text: `Duplicate ${projectDisplayName}`,
            offsetX: 12,
            offsetY: 12,
          })
          setDraggedProjectId(project.id)
          setDragOverLibraryId(undefined)
        },
        onDragEnd: finishProjectDrag,
      }
    },
    [finishProjectDrag, projectActions, dragPreviewId]
  )
  const getLibraryDropTargetProps = useCallback(
    (library: ProjectLibrary): ProjectLibraryDropTargetProps => ({
      // Keep one drop target while the pointer crosses links, icons and text.
      // Otherwise a fast drag can deliver only dragenter before the release.
      'data-project-drag-target': canDropOnLibrary(library) || undefined,
      onDragOver: (event) => {
        const canDrop = event.dataTransfer.types.includes('Files')
          ? canImportToLibrary(library)
          : canDropOnLibrary(library)
        if (!canDrop) {
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOverLibraryId(library.id)
      },
      onDragLeave: (event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return
        }
        setDragOverLibraryId((currentLibraryId) =>
          currentLibraryId === library.id ? undefined : currentLibraryId
        )
      },
      onDrop: (event) => {
        if (
          event.dataTransfer.types.includes('Files') &&
          canImportToLibrary(library)
        ) {
          event.preventDefault()
          event.stopPropagation()
          setDragOverLibraryId(undefined)
          onImportToLibrary(event.dataTransfer, library.id)
          return
        }
        if (!canDropOnLibrary(library)) {
          return
        }
        const droppedProjectId =
          readHomeProjectCardDragData(event.dataTransfer)?.projectId ??
          draggedProject?.id
        const project = projects.find((entry) => entry.id === droppedProjectId)
        if (!project || !canDuplicateProjectToLibrary(project, library)) {
          finishProjectDrag()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        onDuplicateToLibrary(project, library.id)
        finishProjectDrag()
      },
    }),
    [
      canDropOnLibrary,
      canImportToLibrary,
      canDuplicateProjectToLibrary,
      draggedProject?.id,
      finishProjectDrag,
      onDuplicateToLibrary,
      onImportToLibrary,
      projects,
    ]
  )
  const isLibraryDragOver = useCallback(
    (library: ProjectLibrary) => dragOverLibraryId === library.id,
    [dragOverLibraryId]
  )
  useEffect(() => {
    return () => removeDragPreviewElement(dragPreviewId)
  }, [dragPreviewId])
  return useMemo(
    () => ({
      getProjectCardDragProps,
      getLibraryDropTargetProps,
      isLibraryDragOver,
    }),
    [getLibraryDropTargetProps, getProjectCardDragProps, isLibraryDragOver]
  )
}
