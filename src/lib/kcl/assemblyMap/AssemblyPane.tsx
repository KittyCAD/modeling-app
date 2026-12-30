import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { useApp } from '@src/lib/boot'
import { assemblyFileReader } from '@src/lib/kcl/assemblyMap/importGraph'
import fsZds from '@src/lib/fs-zds'
import { loadVertical } from '@src/lib/kcl/assemblyMap/loadVertical'
import { VerticalContent } from '@src/lib/kcl/assemblyMap/VerticalView'
import {
  readPreviewIndex,
  type VerticalResult,
  type VerticalState,
} from '@src/lib/kcl/assemblyMap/vertical'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { isErr } from '@src/lib/trap'
import { settingsService } from '@src/registry/contracts/settings'
import { useEffect, useRef, useState } from 'react'

export default function AssemblyPane({
  layout,
  onClose,
  previewCache,
}: AreaTypeComponentProps & {
  previewCache?: ReadonlySignal<PreviewCache | undefined>
}) {
  useSignals()
  const app = useApp()
  const project = app.projectSignal.value
  const editor = project?.executingEditor.value
  const [menu, setMenu] = useState<HTMLDivElement | null>(null)
  const automatic = getAutomaticallyRenderEnabledFromSettings(
    app.registry.required(settingsService).current.value,
    { reactive: true }
  )
  return (
    <LayoutPanel
      title={layout.label}
      id={layout.id + '-pane'}
      className="min-w-0 min-h-0 overflow-hidden border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        icon="patternLinear3d"
        Menu={<div ref={setMenu} className="contents" />}
        onClose={onClose}
        closeButtonProps={{
          'aria-label': 'Close Assembly Explorer',
          tabIndex: 0,
        }}
      />
      {project && editor ? (
        <AreaMenuTarget.Provider value={menu}>
          <ProjectAssembly
            key={editor.path}
            paused={!automatic && editor.hasEditsSinceLastExecutionSignal.value}
            cache={previewCache?.value}
            project={project}
            src={editor.path}
            contents={editor.codeSignal.value}
          />
        </AreaMenuTarget.Provider>
      ) : (
        <p className="p-3 text-sm text-2">
          Open a KCL file to see its imports.
        </p>
      )}
    </LayoutPanel>
  )
}

function ProjectAssembly({
  project,
  src,
  contents,
  cache,
  paused,
}: {
  paused: boolean
  cache?: PreviewCache
  project: ZDSProject
  src: string
  contents: string
}) {
  useSignals()
  const app = useApp()
  const token = app.auth.useToken()
  const nativeSettings = app.registry.required(kclExecutionSettingsService)
  const revision = nativeSettings.executeRevision.value
  const streamedRevision = nativeSettings.streamedRevision.value
  const tree = project.projectIORefSignal.value
  const [state] = useState(() =>
    signal<VerticalState>({ zoom: 1, autoFit: true, all: false })
  )
  const scroll = useRef<{ left: number; top: number } | null>(null)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<VerticalResult | Error>()

  useEffect(() => {
    if (paused) return
    const controller = new AbortController()
    const { signal } = controller
    const entries = listProjectFiles(tree.children ?? [])
    const operations = app.fileOperations
    const read = assemblyFileReader(
      operations,
      tree.path,
      entries,
      signal,
      (path) => operations.readFile(path)
    )
    const editor = project.executingEditor.peek()
    const start = () => {
      const encoder = new TextEncoder()
      const files = new Map([[src, encoder.encode(contents)]])
      for (const { path } of entries) {
        if (path === src) continue
        const draft =
          editor?.getPendingFileCode(path) ?? project.findEditor(path)?.[1].code
        if (draft !== undefined) files.set(path, encoder.encode(draft))
      }
      void loadVertical({
        cache,
        signal,
        drafts: { src, files },
        read,
        previews: readPreviewIndex(tree.path, entries, (relative) =>
          read(fsZds.join(tree.path, relative))
        ),
        wasmPromise: app.wasmPromise,
        nativeSettings,
        getSettings: () => app.registry.required(settingsService),
        getToken: () => token,
      })
        .then((value) => {
          if (!signal.aborted) setResult(value)
        })
        .catch((cause: unknown) => {
          if (!signal.aborted)
            setResult(
              isErr(cause) ? cause : new Error('Could not read the assembly.')
            )
        })
    }
    const timer = setTimeout(start, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    app,
    project,
    tree,
    src,
    contents,
    paused,
    attempt,
    cache,
    revision,
    streamedRevision,
    nativeSettings,
    token,
  ])

  if (paused && !result)
    return (
      <p className="p-3 text-sm text-2">
        Render your changes to see the assembly.
      </p>
    )
  return (
    <VerticalContent
      data={isErr(result) ? undefined : result}
      error={isErr(result) ? result : undefined}
      retry={() => retry((v) => v + 1)}
      state={state}
      scroll={scroll}
    />
  )
}
