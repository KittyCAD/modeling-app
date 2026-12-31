import { useSignals } from '@preact/signals-react/runtime'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { linkReport } from '@src/lib/billOfMaterials/navigation'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { OpenWorkspaceFile } from '@src/lib/workspaces/registry/contract'
import { hasFile } from '@src/lib/projectSession/next/fileTree'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { useEffect } from 'react'

export default function BillOfMaterialsView({
  active,
  executor,
  getProject,
  getOpenFile,
  getModeling,
  capability,
}: {
  active: boolean
  executor: Executor
  getProject: () => Project | undefined
  getOpenFile: () => OpenWorkspaceFile | undefined
  getModeling: () => ModelingViewContext | undefined
  capability: BillOfMaterialsCapability
}) {
  useSignals()
  const visible = useAreaVisibility()
  useEffect(() => {
    if (active && visible)
      return acquireAutomaticExecution(executor, capability, () =>
        Boolean(capability.revision.value)
      )
  }, [active, visible, executor, capability])
  const result = executor.result(capability).value
  if (result.stale) return <output>Preparing bill of materials…</output>
  const project = getProject()
  const src = result.input?.src
  const open = getOpenFile()
  function sourceAction(file: string) {
    if (!src || !open || !project) return
    const path = fsZds.resolve(fsZds.dirname(src), file)
    if (
      !getRelativePathIfContained(project.contents.path, path) ||
      !hasFile(project, path)
    )
      return
    return () => {
      if (getOpenFile() === open && executor.editor.src.peek() === src)
        open(path, 'newTab')
    }
  }
  const linked =
    visible && active && result.data && !result.error
      ? linkReport(result.data, executor.editor, getModeling)
      : undefined
  return (
    <BillOfMaterialsReport
      source={src}
      sourceAction={sourceAction}
      selections={linked?.selections}
      project={
        project && {
          path: project.contents.path,
          title: project.metadata.title,
        }
      }
      result={result.error ?? linked?.report ?? result.data}
    />
  )
}
