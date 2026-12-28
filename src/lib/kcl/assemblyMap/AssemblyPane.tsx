import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { useApp } from '@src/lib/boot'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import { loadVertical } from '@src/lib/kcl/assemblyMap/loadVertical'
import { VerticalContent } from '@src/lib/kcl/assemblyMap/VerticalView'
import {
  readPreviewIndex,
  type VerticalResult,
  type VerticalState,
} from '@src/lib/kcl/assemblyMap/vertical'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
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
  const project = useApp().projectSignal.value
  const editor = project?.executingEditor.value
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
        onClose={onClose}
        closeButtonProps={{
          'aria-label': 'Close Assembly Explorer',
          tabIndex: 0,
        }}
      />
      {project && editor ? (
        <ProjectAssembly
          key={editor.path}
          cache={previewCache?.value}
          project={project}
          src={editor.path}
          contents={editor.codeSignal.value}
        />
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
}: {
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
    const controller = new AbortController()
    const { signal } = controller
    const entries = listProjectFiles(tree.children ?? [])
    const operations = app.fileOperations
    const read = async (path: string) => {
      signal.throwIfAborted()
      await assertProjectPathWithoutSymlinks(operations, tree.path, path)
      signal.throwIfAborted()
      return operations.readFile(path)
    }
    const editor = project.executingEditor.peek()
    const captureSources = async (paths?: ReadonlySet<string>) => {
      const extensions = await readKclFileExtensions(app.wasmPromise)
      const encoder = new TextEncoder()
      const files = new Map<string, Uint8Array>([
        [src, encoder.encode(contents)],
      ])
      signal.throwIfAborted()
      for (const { path } of entries) {
        if (path === src) continue
        if (
          paths
            ? !paths.has(path)
            : !extensions.some((ext) => path.toLowerCase().endsWith(ext))
        )
          continue
        const draft =
          editor?.getPendingFileCode(path) ?? project.findEditor(path)?.[1].code
        files.set(
          path,
          draft === undefined ? await read(path) : encoder.encode(draft)
        )
      }
      return { src, files }
    }
    const start = () => {
      void loadVertical({
        cache,
        signal,
        captureSources,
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
    attempt,
    cache,
    revision,
    streamedRevision,
    nativeSettings,
    token,
  ])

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
