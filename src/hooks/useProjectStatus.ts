import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'

import type {
  KclProjectPublicationStatus,
  ProjectSummaryResponse,
} from '@kittycad/lib'
import { useEffect, useMemo, useState } from 'react'

export type ProjectStatus = {
  publicationStatus: KclProjectPublicationStatus
  feedback?: string
}

type RemoteProjectReference = {
  remoteProjectId?: string
}

/**
 * Fetches publication status for a single cloud-linked project by its ID.
 */
export function useProjectStatus(
  cloud: Pick<CloudStorageService, 'getProjectStatus'>,
  cloudProjectId: string | undefined,
  token?: string
): ProjectStatus | null {
  type Lookup = { projectId: string; status: ProjectStatus }
  const [lookup, setLookup] = useState<Lookup | null>(null)

  useEffect(() => {
    setLookup(null)
    if (!token || !cloudProjectId) {
      return
    }

    const projectId = cloudProjectId
    let cancelled = false

    async function fetchStatus() {
      try {
        const result = await cloud.getProjectStatus(projectId)
        if (!cancelled) {
          setLookup({ projectId, status: result })
        }
      } catch (e) {
        console.error('Failed to fetch project status', e)
      }
    }

    void fetchStatus()

    return () => {
      cancelled = true
    }
  }, [token, cloudProjectId, cloud])

  return lookup && lookup.projectId === cloudProjectId ? lookup.status : null
}

/**
 * Fetches publication statuses when Home contains a remote-linked project.
 * Loads the complete project index instead of fetching each project individually.
 */
export function useProjectStatuses(
  cloud: Pick<CloudStorageService, 'getProjectStatuses'>,
  homeProjects: readonly RemoteProjectReference[] | undefined,
  token?: string
): Map<string, ProjectStatus> {
  const [remoteProjects, setRemoteProjects] = useState<
    ProjectSummaryResponse[]
  >([])

  const remoteProjectIdsKey = useMemo(
    () =>
      homeProjects
        ?.flatMap((project) =>
          project.remoteProjectId ? [project.remoteProjectId] : []
        )
        .toSorted()
        .join(',') ?? '',
    [homeProjects]
  )
  useEffect(() => {
    if (!token || !remoteProjectIdsKey) {
      setRemoteProjects([])
      return
    }

    let cancelled = false

    async function fetchStatuses() {
      try {
        const result = await cloud.getProjectStatuses()
        if (!cancelled) {
          setRemoteProjects(result)
        }
      } catch (e) {
        console.error('Failed to fetch project statuses', e)
      }
    }

    void fetchStatuses()

    return () => {
      cancelled = true
    }
  }, [token, remoteProjectIdsKey, cloud])

  return useMemo(() => {
    const map = new Map<string, ProjectStatus>()
    for (const remote of remoteProjects) {
      map.set(remote.id, {
        publicationStatus: remote.publication_status,
        feedback: remote.publication?.feedback ?? undefined,
      })
    }
    return map
  }, [remoteProjects])
}
