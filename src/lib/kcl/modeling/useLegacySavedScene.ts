import { getKclVersion } from '@src/lang/wasm'
import { hasPendingActiveTextFileWrite } from '@src/lib/activeTextFile'
import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import {
  openSavedKclScene,
  type SavedKclSceneOpening,
} from '@src/lib/kcl/modeling/savedScene'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import type { ZDSProject } from '@src/lib/projectSession/project'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { useEffect, useState } from 'react'

/** Decide whether the classic viewport can open from a saved entrypoint. */
export function useLegacySavedScene(
  enabled: boolean,
  wasm: ModuleType,
  token: string | undefined
) {
  const { project, fileOperations, registry } = useApp()
  const source = project?.executingPath
  const projectId = project?.projectIORefSignal.value.cloudProjectId
  const cloud = registry.optional(cloudStorageService)
  const executionSettings = registry.optional(kclExecutionSettingsService)
  const [active, setActive] = useState<{
    project: ZDSProject
    source: string
    token: string | undefined
    opening?: SavedKclSceneOpening
  }>()

  useEffect(() => {
    if (!enabled || !project || !source || !projectId || !cloud) return
    const lifetime = new AbortController()
    const opening = openSavedKclScene({
      cloud,
      projectId,
      source,
      projectSignal: lifetime.signal,
      readInput: () => [
        project.executingPath,
        project.executingEditor.value?.codeSignal.value,
        executionSettings?.legacyExecuteRevision.value,
      ],
      getLibraryVersion: async () => getKclVersion(wasm),
      canReuse: async () => {
        if (hasPendingActiveTextFileWrite(project.path)) return false
        // The legacy session can reuse an open editor with unsaved changes.
        const matches = await Promise.all(
          [...project.editors].map(
            async ([path, editor]) =>
              (await readTextFile(fileOperations, path.peek())) ===
              editor.codeSignal.peek()
          )
        )
        return (
          matches.every(Boolean) && !hasPendingActiveTextFileWrite(project.path)
        )
      },
    })
    setActive({ project, source, token, opening })
    return () => {
      opening?.dispose()
      lifetime.abort()
    }
  }, [
    cloud,
    enabled,
    executionSettings,
    fileOperations,
    project,
    projectId,
    source,
    token,
    wasm,
  ])

  if (!enabled || !project || !source || !projectId || !cloud)
    return { type: 'live' } as const
  if (
    active?.project !== project ||
    active.source !== source ||
    active.token !== token
  )
    return { type: 'loading' } as const
  const opening = active.opening
  const state = opening?.state.value
  if (opening && state?.type === 'saved') return { ...state, opening }
  if (opening && state?.type === 'live') return { ...state, opening }
  if (state?.type === 'loading') return { type: 'loading' } as const
  return { type: 'live' } as const
}
