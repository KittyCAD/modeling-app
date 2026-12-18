import type { MlCopilotFile } from '@kittycad/lib'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import type { deliveredResults, ProjectReport } from '@src/lib/analysis/reports'
import type { RunHistory } from '@src/lib/analysis/runs'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

type PlotStorage = Required<Pick<Services, 'operations' | 'projects'>> & {
  opening: OpenProjectSession
  history: RunHistory
}

export const isPng = (data: Uint8Array | number[]) =>
  [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => data[i] === byte)

export function unsavedPlots(
  report: ProjectReport,
  plots: ReturnType<typeof deliveredResults>['plots']
) {
  return Array.from(plots.values())
    .map((item) => item.file)
    .filter(
      (file) =>
        isPng(file.data) &&
        !report.plots.some((plot) => plot.name === file.name)
    )
}

export async function savePlots(
  { opening, history, projects, operations }: PlotStorage,
  report: ProjectReport,
  files: MlCopilotFile[]
) {
  const saveState = history.reportState(report.id).save
  if (saveState.peek().saving) {
    return
  }
  const root = opening.project.peek().contents.path
  const folder = 'analysis/' + report.id + '/'
  const current = () =>
    !history.lifetime.aborted &&
    projects.currentSession.peek() === opening &&
    opening.project.peek().metadata.readWriteAccess
  if (!current()) {
    return
  }
  saveState.value = { saving: true }
  let failure: string | undefined
  try {
    for (const file of files) {
      const path = fsZds.join(root, folder, file.name)
      if (!current()) {
        return
      }
      await assertProjectPathWithoutSymlinks(operations, root, path)
      if (!current()) {
        return
      }
      await operations.createFile(path, Uint8Array.from(file.data))
      if (history.lifetime.aborted) {
        return
      }
      const problem = projects.applyFileMutation(opening, {
        type: 'created',
        path,
      })
      if (problem) {
        failure = problem.message
        return
      }
    }
  } catch (cause) {
    failure =
      cause instanceof Error ? cause.message : 'Could not save the plots.'
  } finally {
    saveState.value = { saving: false, error: failure }
  }
}
