import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  type AccessProps,
  EmptyAnalysis,
  SimulationAccess,
} from '@src/lib/analysis/EmptyAnalysis'
import type { MeshSettings } from '@src/lib/analysis/mesh'
import { Report, type ReportView } from '@src/lib/analysis/Report'
import { projectReports } from '@src/lib/analysis/reports'
import { RunPicker } from '@src/lib/analysis/RunPicker'
import type { RunHistory } from '@src/lib/analysis/runs'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import styles from './Analysis.module.css'

export type Services = {
  cloud?: Pick<CloudStorageService, 'checkForUpdates'>
  projects?: ProjectSessionService
  operations?: FileOperationsRegistryService
  editors?: EditorsService
}

export default function AnalysisArea({
  opening,
  history,
  auth,
  operations,
  projects,
  editors,
  cloud,
}: ProjectAreaProps & Services & AccessProps & { history: RunHistory }) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const contents = opening.project.value.contents
  const revision = history.revision.value
  const reports = useMemo(
    () =>
      operations
        ? projectReports(opening, operations, contents.children, revision)
        : [],
    [opening, operations, contents, revision]
  )
  const [selected, select] = useState<string>()
  const body = useRef<HTMLDivElement>(null)
  const requested = history.requested.value
  useLayoutEffect(() => {
    if (!requested || requested !== history.requested.peek()) {
      return
    }
    const placement = body.current
      ?.closest('[data-area-id]')
      ?.getAttribute('data-area-id')
    if (placement === requested.placement) {
      select(requested.id)
      history.requested.value = undefined
    }
  }, [history, requested])
  const [view, setView] = useState<ReportView>('3D')
  const [mesh, setMesh] = useState<MeshSettings>({ wireframe: false })
  const report = selected
    ? reports.find((entry) => entry.id === selected)
    : reports[0]
  const { busy, error } = history.refresh.value

  if (!operations) {
    return (
      <p role="alert" className="p-3">
        Project files are unavailable. Reopen this project to load analysis
        results.
      </p>
    )
  }

  return (
    <div ref={body} className={styles.area}>
      <div className={styles.content}>
        {report ? (
          <Report
            key={report.id + ':' + report.revision}
            opening={opening}
            report={report}
            preferredView={view}
            onViewChange={setView}
            settings={mesh}
            onSettingsChange={setMesh}
            actor={
              chat?.opening === opening
                ? chat.controller.value?.actor
                : undefined
            }
            history={history}
            operations={operations}
            projects={projects}
            editors={editors}
          />
        ) : busy ? (
          <output className="m-auto p-3">Looking for saved results…</output>
        ) : selected ? (
          <p role="alert" className="p-3">
            This run is unavailable. Refresh or choose another saved run.
          </p>
        ) : !error ? (
          <EmptyAnalysis project />
        ) : null}
      </div>
      <SimulationAccess auth={auth} revision={revision} saved={!!report} />
      <RunPicker
        opening={opening}
        reports={reports}
        history={history}
        selected={report?.id}
        select={select}
        projects={projects}
        operations={operations}
        cloud={cloud}
      />
    </div>
  )
}
