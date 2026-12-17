import { Socket } from '@src/lib/socket'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { decodeZookeeperSocketMessage } from '@src/lib/zookeeper/replayProtocol'
import { parseMlCopilotModesResult } from '@src/lib/zookeeper/zookeeperManagerMachine'
import { createProjectLibraryArgument } from '@src/lib/homeProjects/commands'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Logo } from '@src/components/Logo'
import { useApp } from '@src/lib/boot'
import { DEFAULT_PROJECT_NAME, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import { firstPromptKey } from '@src/lib/zookeeper/components/composerDraft'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { ZookeeperConversationInput } from '@src/lib/zookeeper/components/ZookeeperConversation'
import {
  composerLauncherService,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/registry/contracts/router'

export function HomeComposer() {
  useSignals()
  const app = useApp()
  const navigation = useRecentChatNavigation()
  const sessions = app.registry.optional(homeComposerPrompts)
  useLayoutEffect(() => {
    sessions?.setActiveKey(firstPromptKey())
    return () => {
      if (sessions?.activeKey.peek() === firstPromptKey())
        sessions.setActiveKey(undefined)
      discardDictation()
    }
  }, [sessions])
  const layout = app.registry
    .optional(workspaceTabsService)
    ?.library.active.value?.get()
  const collapsed =
    layout &&
    !leaves(layout).some(
      (area) => area.areaId === 'home.composer' && !area.collapsed
    )
  useLayoutEffect(() => {
    if (collapsed) discardDictation()
  }, [collapsed])
  const signedIn = app.auth.isLoggedIn.value
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const creating = useRef(false)
  const container = useRef<HTMLDivElement>(null)
  const focusHome = sessions?.focusHome.value
  useEffect(() => {
    if (!sessions || !focusHome || collapsed || !signedIn || busy) return
    // The tab switch can remount Home before the browser paints it.
    const frame = requestAnimationFrame(() => {
      container.current?.querySelector('textarea')?.focus()
      sessions.setFocusHome(false)
    })
    return () => cancelAnimationFrame(frame)
  }, [sessions, focusHome, collapsed, signedIn, busy])
  const launcher = app.registry.optional(composerLauncherService)
  useLayoutEffect(
    () =>
      launcher?.attach(() =>
        container.current?.querySelector('textarea')?.focus()
      ),
    [launcher]
  )

  const [modes, setModes] =
    useState<ReturnType<typeof parseMlCopilotModesResult>>(null)
  const token = app.auth.token.value
  useEffect(() => {
    setModes(null)
    if (!signedIn || !token) return
    const abort = new AbortController()
    let socket: WebSocket | undefined
    const timeout = setTimeout(() => {
      abort.abort()
      socket?.close()
    }, 10000)
    void Socket(WebSocket, withZookeeperWebSocketURL(), token, abort.signal)
      .then((ws) => {
        if (abort.signal.aborted) {
          ws.close()
          return
        }
        socket = ws
        ws.binaryType = 'arraybuffer'
        ws.onmessage = (event) => {
          if (abort.signal.aborted) return
          try {
            const message: unknown =
              typeof event.data === 'string'
                ? JSON.parse(event.data)
                : decodeZookeeperSocketMessage(new Uint8Array(event.data))
            const result = parseMlCopilotModesResult(message)
            if (result) {
              setModes(result)
              ws.close()
              clearTimeout(timeout)
            }
          } catch {
            ws.close()
          }
        }
        ws.send(JSON.stringify({ type: 'list_modes' }))
      })
      .catch(() => {
        /* Project setup retries mode discovery. */
      })
    return () => {
      clearTimeout(timeout)
      abort.abort()
      socket?.close()
    }
  }, [signedIn, token])

  async function start(
    text: string,
    mode: string | undefined,
    attachments: File[],
    libraryId?: string
  ): Promise<boolean> {
    if (creating.current || !app.auth.isLoggedIn.peek()) return false
    const targets = app.getCreateProjectLibraryTargets()
    const router = app.registry.required(routerService)
    const from = router.location.peek()
    if (!libraryId && targets.length > 1) {
      const current = app.currentProjectLibraryIdSignal.peek()
      const initial =
        targets.find((t) => t.library.id === current) ?? targets[0]
      const library = createProjectLibraryArgument(
        () =>
          targets.map(({ library }) => ({
            name: library.commandLabel ?? library.title,
            value: library.id,
            isCurrent: library.id === initial.library.id,
          })),
        () => initial.library.id
      )
      return new Promise((resolve) => {
        const commands = app.commands
        commands.send({ type: 'Open' })
        let submitted = false
        const subscription = commands.actor.subscribe((snapshot) => {
          if (snapshot.matches('Closed')) {
            subscription.unsubscribe()
            if (!submitted) resolve(false)
          }
        })
        commands.send({
          type: 'Select command',
          data: {
            command: {
              name: 'Create project',
              commandBarAnchor: container,
              groupId: 'projects',
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              args: {
                libraryId: { ...library, prepopulate: false, required: true },
              },
              onSubmit(record) {
                submitted = true
                if (
                  router.location.peek() !== from ||
                  app.auth.token.peek() !== token ||
                  typeof record?.libraryId !== 'string'
                ) {
                  resolve(false)
                  return
                }
                resolve(start(text, mode, attachments, record.libraryId))
              },
            },
          },
        })
      })
    }
    const target = libraryId
      ? targets.find((t) => t.library.id === libraryId)
      : targets[0]
    if (!target) {
      setError('Add a writable project library before starting a design.')
      return false
    }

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
      if (
        router.location.peek() !== from ||
        app.auth.token.peek() !== token ||
        !app.auth.isLoggedIn.peek()
      ) {
        return false
      }
      const ref =
        target.library.type === CLOUD_PROJECT_LIBRARY_TYPE &&
        project.cloudProjectId
          ? { kind: 'cloud' as const, id: project.cloudProjectId }
          : { kind: 'local' as const, path: project.path }
      discard = handoff.store(project.path, { text, mode, attachments })
      const opened = await navigation.openProject(ref, undefined, true)
      if (!opened) discard()
      return opened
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
          className="mx-auto mb-6 block h-auto w-[126px] max-w-full text-primary"
        />
        <ZookeeperConversationInput
          draftKey={firstPromptKey()}
          composer={{
            autoFocus: false,
            onNewChat: navigation.newChat,
            home: true,
            projectPicker: <HomeProjectPicker />,
          }}
          disabled={!signedIn || busy}
          contexts={[]}
          needsReconnect={false}
          onProcess={start}
          modeOptions={modes?.modeOptions}
          initialMlCopilotMode={
            sessions?.reasoning.value ??
            app.settings.current.value.app.zookeeperMode.user ??
            modes?.defaultMode
          }
          onMlCopilotModeChange={(mode) => sessions?.setReasoning(mode)}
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
