import { useSignals } from '@preact/signals-react/runtime'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type {
  Executor,
  ExecutionResult,
} from '@src/lib/executors/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { linkReport } from '@src/lib/billOfMaterials/navigation'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { OpenWorkspaceFile } from '@src/lib/workspaces/registry/contract'
import { hasFile } from '@src/lib/projectSession/next/fileTree'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { useEffect } from 'react'

// A read failure can precede diagnostics. Without a viewport, Modeling may
// wait for a scene indefinitely while the source report is already usable.
export function reportStatus(
  execution: { running: boolean; error?: Error } | undefined,
  hasScene: boolean,
  hasErrors: boolean,
  capture?: ExecutionResult
) {
  const running = Boolean(capture?.running || (hasScene && execution?.running))
  if (hasErrors)
    return {
      error: new Error('Fix the KCL errors to update the bill of materials.'),
    }
  if (execution?.error || (capture?.error && !capture.stale))
    return {
      error: new Error(
        'Run the model successfully to update the bill of materials.'
      ),
    }
  return { running }
}

export default function BillOfMaterialsView({
  active,
  executor,
  hasErrors,
  getCapture,
  getProject,
  getOpenFile,
  getModeling,
  capability,
}: {
  active: boolean
  executor: Executor
  hasErrors: (sources: ReadonlySet<string>) => boolean
  getCapture: () => ExecutionResult | undefined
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
  const view = getModeling()
  const execution =
    view?.executor.editor === executor.editor
      ? view.viewExecution.state.value
      : undefined
  const project = getProject()
  const src = result.input?.src
  const open = getOpenFile()
  // The next capture won't include deleted files. Resolve direct imports
  // once for the links, the missing-file check and open editor diagnostics.
  const paths = new Map<string, string>()
  let missing: string | undefined
  if (src && project) {
    for (const file of result.data?.files ?? []) {
      const path = fsZds.resolve(fsZds.dirname(src), file)
      if (
        getRelativePathIfContained(project.contents.path, path) &&
        hasFile(project, path)
      )
        paths.set(file, path)
      else missing ??= file
    }
  }
  const status = reportStatus(
    execution,
    Boolean(view?.session.resource.value),
    hasErrors(new Set(paths.values())),
    getCapture()
  )
  const { running } = status
  const error =
    result.error ??
    (missing
      ? new Error(
          'Cannot find ' +
            fsZds.basename(missing) +
            ' in this project. Restore the file or update its import.'
        )
      : status.error)
  function sourceAction(file: string) {
    const path = paths.get(file)
    if (!open || !path) return
    return () => {
      if (getOpenFile() === open && executor.editor.src.peek() === src)
        open(path, 'newTab')
    }
  }
  const linked =
    visible && active && result.data && !error && !running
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
      result={error ?? linked?.report ?? result.data}
      running={running}
      files={result.data?.files}
    />
  )
}
