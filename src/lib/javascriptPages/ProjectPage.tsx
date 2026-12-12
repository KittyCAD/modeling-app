import { useEffect, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { activeTextFileEdit } from '@src/lib/activeTextFile'
import { useApp } from '@src/lib/boot'
import { projectPageSources } from '@src/lib/javascriptPages/projectPageSources'
import { PageView } from '@src/lib/javascriptPages/PageView'
import { isPageScript } from '@src/lib/javascriptPages/script'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { PageResult } from '@src/lib/javascriptPages/execute'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { isErr } from '@src/lib/trap'

export function ProjectPage({
  project,
  files,
  file,
  engine,
}: {
  project: ZDSProject
  files: FileEntry[]
  file: FileEntry
  engine: PageEngine
}) {
  useSignals()
  const app = useApp()
  const edit = activeTextFileEdit.value
  const sourceEdit = edit && isPageScript(edit.path) ? edit : null
  const editor = project.executingEditor.value
  const generation = editor?.engineSceneGenerationSignal.value
  const revision = engine.revision.value
  const [state, setState] = useState<{
    src: string
    output: PageResult | Error
  }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const sources = projectPageSources(project, files, app.fileOperations)
    const run = async () =>
      engine.execute({
        src: file.path,
        contents: new TextDecoder().decode(
          await sources.read(file.path, controller.signal)
        ),
        signal: controller.signal,
        ...sources,
      })
    const timer = setTimeout(() => {
      void run()
        .catch((cause: unknown) =>
          isErr(cause) ? cause : new Error(String(cause))
        )
        .then((output) => {
          if (!controller.signal.aborted) setState({ src: file.path, output })
        })
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    project,
    files,
    file,
    sourceEdit,
    app,
    engine,
    generation,
    editor,
    revision,
    attempt,
  ])
  const output = state?.src === file.path ? state.output : undefined
  return isErr(output) ? (
    <p className="p-3" role="alert">
      {output.message}{' '}
      <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
    </p>
  ) : output ? (
    <PageView
      key={file.path}
      result={output}
      preferences={engine.preferences}
    />
  ) : (
    <p className="p-3" role="status">
      Opening page…
    </p>
  )
}
