import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { executeInstructions } from '@src/lib/assemblyInstructions/execute'
import { GuideReader } from '@src/lib/assemblyInstructions/GuideReader'
import {
  readAssembly,
  type Assembly,
} from '@src/lib/assemblyInstructions/model'
import type { Guide } from '@src/lib/assemblyInstructions/guide'
import { useApp } from '@src/lib/boot'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { legacySources } from '@src/lib/assemblyInstructions/legacySources'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { settingsService } from '@src/registry/contracts/settings'
import { isErr, reportRejection } from '@src/lib/trap'
import { resolveProjectTextLink } from '@src/lib/markdown/projectLinks'
import {
  clearActiveTextFile,
  openActiveTextFile,
} from '@src/lib/activeTextFile'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import fsZds from '@src/lib/fs-zds'

export default function LegacyGuide({
  project,
  files,
  manifest,
}: {
  project: ZDSProject
  files: FileEntry[]
  manifest: string
}) {
  useSignals()
  const app = useApp()
  const settings = app.registry.required(settingsService)
  const native = app.registry.required(kclExecutionSettingsService)
  const revision = native.executeRevision.value
  const token = app.auth.useToken()
  const generation =
    project.executingEditor.value?.engineSceneGenerationSignal.value
  const [step, setStep] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<
    | {
        guide: Guide
        assembly: Assembly
        preferences: ReturnType<
          typeof createScenePresentationPreferences
        >['localRenderer']
      }
    | Error
  >()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const preferences = createScenePresentationPreferences(
      () => settings.current.value
    )
    let assembly: Assembly | undefined
    const { read, capture } = legacySources(project, files, app.fileOperations)
    async function load() {
      const data = await executeInstructions({
        src: manifest,
        contents: new TextDecoder().decode(await read(manifest, signal)),
        signal,
        capture,
        projectRoot: project.path,
        wasm: app.wasmPromise,
        native,
        settings,
        token,
      })
      signal.throwIfAborted()
      if (isErr(data)) return Promise.reject(data)
      const parsed = await readAssembly(data.bytes, data.owners)
      if (signal.aborted) {
        parsed.dispose()
        return
      }
      assembly = parsed
      setView({
        guide: data.guide,
        assembly,
        preferences: preferences.localRenderer,
      })
    }
    setView(undefined)
    void load().catch((cause: unknown) => {
      if (!signal.aborted)
        setView(isErr(cause) ? cause : new Error(String(cause)))
    })
    return () => {
      controller.abort()
      preferences.dispose()
      assembly?.dispose()
    }
  }, [
    app,
    project,
    files,
    manifest,
    settings,
    native,
    token,
    revision,
    generation,
    attempt,
  ])
  if (view instanceof Error)
    return (
      <div role="alert" className="p-5">
        {view.message}{' '}
        <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
      </div>
    )
  if (!view)
    return (
      <div role="status" className="p-5">
        Opening assembly…
      </div>
    )
  const { guide } = view
  function followLink(href: string) {
    const path = resolveProjectTextLink(manifest, href, files)
    if (!path) return false
    if (
      fsZds.dirname(path) === fsZds.dirname(manifest) &&
      (path === manifest ||
        guide.steps.some((s) => s.file === fsZds.basename(path)))
    ) {
      setStep(path === manifest ? undefined : fsZds.basename(path))
    } else if (/\.kcl$/i.test(path)) {
      clearActiveTextFile()
      app.projectSession
        .openFile(path, { projectPath: project.path })
        .catch(reportRejection)
      app.layout.openPane(DefaultLayoutPaneID.Code)
    } else {
      app.layout.openPane(DefaultLayoutPaneID.Code)
      openActiveTextFile(app.fileOperations, path).catch(reportRejection)
    }
    return true
  }
  return (
    <GuideReader
      compactNavigation
      followLink={followLink}
      {...view}
      initialStep={step}
      openStep={setStep}
    />
  )
}
