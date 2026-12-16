import { useLayoutEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Logo } from '@src/components/Logo'
import { useApp } from '@src/lib/boot'
import { DEFAULT_PROJECT_NAME, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { err } from '@src/lib/trap'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { ZookeeperConversationInput } from '@src/lib/zookeeper/components/ZookeeperConversation'
import {
  composerLauncherService,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/registry/contracts/router'

export function HomeComposer() {
  useSignals()
  const app = useApp()
  const signedIn = app.auth.isLoggedIn.value
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const creating = useRef(false)
  const container = useRef<HTMLDivElement>(null)
  const launcher = app.registry.optional(composerLauncherService)
  useLayoutEffect(
    () =>
      launcher?.attach(() =>
        container.current?.querySelector('textarea')?.focus()
      ),
    [launcher]
  )

  async function start(text: string, _mode: unknown, attachments: File[]) {
    if (creating.current || !app.auth.isLoggedIn.peek()) return false
    const target = app.getCreateProjectLibraryTargets()[0]
    if (!target) {
      setError('Add a writable project library before starting a design.')
      return false
    }

    const router = app.registry.required(routerService)
    const from = router.location.peek()
    const handoff = app.registry.required(homeComposerPrompts)
    creating.current = true
    setBusy(true)
    setError('')
    let discard: (() => void) | undefined
    try {
      const title = app.projectLibraries.defaultProjectName
      const units = app.settings.current
        .peek()
        .modeling.defaultUnit.getFallback('project')
      const project = await target.createProject.run({
        library: target.library,
        requestedProjectName: getProjectDirectoryNameFromTitle(
          title,
          DEFAULT_PROJECT_NAME
        ),
        requestedProjectTitle: title,
        initialProject: {
          entrypointFilePath: PROJECT_ENTRYPOINT,
          files: [
            {
              requestedFileName: PROJECT_ENTRYPOINT,
              requestedData: new TextEncoder().encode(
                `@settings(defaultLengthUnit = ${units}, kclVersion = ${DEFAULT_KCL_VERSION})\n`
              ),
            },
          ],
        },
      })
      if (!project?.default_file) {
        setError('Could not create the project. Your prompt is still here.')
        return false
      }
      if (router.location.peek() !== from || !app.auth.isLoggedIn.peek()) {
        return false
      }
      const ref =
        target.library.type === CLOUD_PROJECT_LIBRARY_TYPE &&
        project.cloudProjectId
          ? { kind: 'cloud' as const, id: project.cloudProjectId }
          : { kind: 'local' as const, path: project.path }
      discard = handoff.store(project.path, { text, attachments })
      await router.navigate(
        projectWorkspaceHref({
          scope: 'file',
          file: { project: ref, path: PROJECT_ENTRYPOINT },
        }),
        { state: newWorkspaceTabHistory }
      )
      return true
    } catch (cause) {
      err(cause)
      discard?.()
      setError('Could not open the new project. Your prompt is still here.')
      return false
    } finally {
      creating.current = false
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-0 flex-1 overflow-y-auto p-4">
      <div ref={container} className="m-auto w-full max-w-[540px]">
        <Logo
          role="img"
          aria-label="Zoo"
          className="mx-auto mb-5 block h-auto w-[126px] max-w-full text-primary"
        />
        <ZookeeperConversationInput
          composer={{ autoFocus: false, home: true }}
          disabled={!signedIn || busy}
          contexts={[]}
          needsReconnect={false}
          onProcess={start}
          onCancel={() => {}}
          hasPromptCompleted
          hasAlreadySentPrompts={false}
          isProcessing={false}
          queue={[]}
          onRemoveFromQueue={() => {}}
        />
        {busy && (
          <p role="status" className="px-2 text-sm">
            Creating project...
          </p>
        )}
        {error && (
          <p role="alert" className="px-2 text-sm">
            {error}
          </p>
        )}
        {!signedIn && (
          <p role="status" className="px-2 text-sm">
            Sign in to start a design with Zookeeper.
          </p>
        )}
      </div>
    </div>
  )
}
