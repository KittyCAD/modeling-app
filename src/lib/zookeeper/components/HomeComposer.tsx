import { Socket } from '@src/lib/socket'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { decodeZookeeperSocketMessage } from '@src/lib/zookeeper/replayProtocol'
import { parseMlCopilotModesResult } from '@src/lib/zookeeper/zookeeperManagerMachine'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import {
  createProjectForm,
  createProjectInLibrary,
  type ProjectDetails,
} from '@src/lib/homeProjects/createProject'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Spinner } from '@src/components/Spinner'
import { useApp } from '@src/lib/boot'
import { DEFAULT_PROJECT_NAME } from '@src/lib/constants'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import { ComposerLogo } from '@src/lib/zookeeper/components/ComposerLogo'
import { loadProjectChat } from '@src/lib/zookeeper/components/ProjectChat'
import styles from './Composer.module.css'
import { firstPromptKey } from '@src/lib/zookeeper/components/composerDraft'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import {
  getHomePromptTop,
  ZookeeperConversationInput,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import {
  composerLauncherService,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/registry/contracts/router'

type ProjectActivity = {
  revision: number
  kind: 'working' | 'error'
  message: string
}

export function HomeComposer() {
  // Choose the static or animated entrance before the composer's first paint.
  const preference = useContext(ReduceMotionContext)
  return preference === null ? null : <HomeComposerContent />
}

function HomeComposerContent() {
  useSignals()
  const app = useApp()
  const navigation = useRecentChatNavigation()
  const sessions = app.registry.optional(homeComposerPrompts)
  useLayoutEffect(
    () => sessions?.attachHome(firstPromptKey(), discardDictation),
    [sessions]
  )
  const layout = app.registry
    .optional(workspaceTabsService)
    ?.selection.value?.arrangement.get()
  const collapsed =
    layout &&
    !leaves(layout).some(
      (area) => area.areaId === 'home.composer' && !area.collapsed
    )
  useLayoutEffect(() => {
    if (collapsed) discardDictation()
  }, [collapsed])
  const signedIn = app.auth.isLoggedIn.value
  const [projectActivity, setProjectActivity] = useState<ProjectActivity>()
  const creating = useRef<number>(undefined)
  const container = useRef<HTMLDivElement>(null)
  const homeChat = sessions?.homeChat.value
  const activity =
    projectActivity?.revision === homeChat?.revision
      ? projectActivity
      : undefined
  const busy = activity?.kind === 'working'
  useEffect(() => {
    if (!sessions || !homeChat?.focus || collapsed || !signedIn || busy) return
    // The tab switch can remount Home before the browser paints it.
    const frame = requestAnimationFrame(() => {
      container.current?.querySelector('textarea')?.focus()
      sessions.clearHomeFocus()
    })
    return () => cancelAnimationFrame(frame)
  }, [sessions, homeChat, collapsed, signedIn, busy])
  const launcher = app.registry.optional(composerLauncherService)
  useLayoutEffect(
    () =>
      launcher?.attach(() => {
        const input = container.current?.querySelector('textarea')
        if (!input?.checkVisibility({ visibilityProperty: true })) return false
        input.focus()
        return document.activeElement === input
      }),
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

  function defaultUnits() {
    return app.settings.current
      .peek()
      .modeling.defaultUnit.getFallback('project')
  }

  function askForProject() {
    const commands = app.commands
    if (!commands.actor.getSnapshot().matches('Closed')) return
    const details = Promise.withResolvers<ProjectDetails | undefined>()
    const command = createProjectForm({
      getTargets: app.getCreateProjectLibraryTargets,
      getCurrentLibraryId: () => app.currentProjectLibraryIdSignal.peek(),
      getDefaultUnits: defaultUnits,
      commandBarAnchor: container,
      onSubmit: details.resolve,
    })
    commands.send({ type: 'Open' })
    const subscription = commands.actor.subscribe((snapshot) => {
      if (snapshot.matches('Closed')) {
        subscription.unsubscribe()
        details.resolve(undefined)
      }
    })
    commands.send({ type: 'Select command', data: { command } })
    return details.promise
  }

  async function start(
    text: string,
    mode: string | undefined,
    attachments: File[]
  ): Promise<boolean> {
    const handoff = app.registry.required(homeComposerPrompts)
    const { revision } = handoff.homeChat.peek()
    if (creating.current === revision || !app.auth.isLoggedIn.peek())
      return false
    const router = app.registry.required(routerService)
    const from = router.location.peek()
    const isCurrent = () =>
      handoff.homeChat.peek().revision === revision &&
      router.location.peek() === from &&
      app.auth.token.peek() === token &&
      app.auth.isLoggedIn.peek()
    const showError = (message: string) => {
      if (isCurrent()) setProjectActivity({ revision, kind: 'error', message })
    }
    if (!app.getCreateProjectLibraryTargets().length) {
      showError('Add a writable project library before starting a design.')
      return false
    }
    const details = await askForProject()
    if (!details || !isCurrent()) return false

    creating.current = revision
    setProjectActivity({
      revision,
      kind: 'working',
      message: 'Creating project…',
    })
    let opened = false
    try {
      await loadProjectChat()
      if (!isCurrent()) return false
      const project = await createProjectInLibrary(
        details,
        app.getCreateProjectLibraryTargets(),
        DEFAULT_PROJECT_NAME,
        defaultUnits()
      )
      if (project instanceof Error) {
        showError(project.message)
        return false
      }
      if (!project?.default_file) {
        showError('Could not create the project. Your prompt is still here.')
        return false
      }
      if (!isCurrent()) return false
      const ref =
        project.address.type === 'cloud'
          ? { kind: 'cloud' as const, id: project.address.projectId }
          : { kind: 'local' as const, path: project.address.path }
      opened = await navigation.openNewProject(ref, {
        projectPath: project.path,
        text,
        mode,
        attachments,
        composerTop: getHomePromptTop(container.current),
      })
      return opened
    } catch (cause) {
      err(cause)
      showError('Could not open the new project. Your prompt is still here.')
      return false
    } finally {
      if (creating.current === revision) creating.current = undefined
      // The router can resolve before Home unmounts. Don't replay the logo.
      if (!opened) {
        setProjectActivity((current) =>
          current?.revision === revision && current.kind === 'working'
            ? undefined
            : current
        )
      }
    }
  }

  return (
    <div className="grid min-h-0 flex-1 overflow-y-auto p-4">
      <div className={`${styles.home} m-auto w-full min-w-0 max-w-[540px]`}>
        <div className="relative h-[66px]">
          <ComposerLogo visible={!activity} />
          <section
            aria-label="Zookeeper activity"
            className="absolute inset-0 flex items-end overflow-y-auto px-2 pb-2 text-xs text-2"
          >
            {activity && (
              <p
                role={busy ? 'status' : 'alert'}
                className="flex items-center gap-2"
              >
                {busy && (
                  <Spinner
                    aria-hidden="true"
                    className="size-3 shrink-0 text-ml-green motion-reduce:[&>circle]:animate-none"
                  />
                )}
                {activity.message}
              </p>
            )}
          </section>
        </div>
        <ZookeeperConversationInput
          composerBoxRef={container}
          draftKey={firstPromptKey()}
          composer={{
            autoFocus: false,
            onNewChat: navigation.newChat,
            home: true,
            projectPicker: <HomeProjectPicker />,
          }}
          disabled={!signedIn || busy}
          commandPending={busy}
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
        {!signedIn && (
          <p role="status" className="px-2 text-sm">
            Sign in to start a design with Zookeeper.
          </p>
        )}
      </div>
    </div>
  )
}
