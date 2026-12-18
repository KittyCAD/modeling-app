import { ComposerLogo } from '@src/lib/zookeeper/components/ComposerLogo'
import { Socket } from '@src/lib/socket'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { decodeZookeeperSocketMessage } from '@src/lib/zookeeper/replayProtocol'
import { parseMlCopilotModesResult } from '@src/lib/zookeeper/zookeeperManagerMachine'
import { commandKey } from '@src/lib/commandUtils'
import { baseUnitsUnion } from '@src/lib/settings/settingsTypes'
import {
  ReduceMotionContext,
  useReducedMotion,
} from '@src/lib/settings/ReduceMotionContext'
import type { ProjectsCommandSchema } from '@src/lib/homeProjects/commands'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Spinner } from '@src/components/Spinner'
import { useApp } from '@src/lib/boot'
import {
  DEFAULT_PROJECT_NAME,
  MAX_PROJECT_NAME_LENGTH,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import { ZookeeperConversationWelcome } from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import { loadProjectChat } from '@src/lib/zookeeper/components/ProjectChat'
import styles from './Composer.module.css'
import {
  firstPromptKey,
  useComposerPrompt,
} from '@src/lib/zookeeper/components/composerDraft'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { ZookeeperConversationInput } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { useHomeChatTransition } from '@src/lib/zookeeper/components/useHomeChatTransition'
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

async function validateTitle({ data }: { data: { name?: string } }) {
  const title = data.name?.trim()
  if (!title) return 'Enter a project title.'
  const folder = getProjectDirectoryNameFromTitle(title, DEFAULT_PROJECT_NAME)
  if (folder.length > MAX_PROJECT_NAME_LENGTH)
    return `Project names can have up to ${MAX_PROJECT_NAME_LENGTH} characters.`
  return true
}

export function HomeComposer() {
  // Choose the static or animated entrance before the composer's first paint.
  const preference = useContext(ReduceMotionContext)
  return preference === null ? null : <HomeComposerContent />
}

function HomeComposerContent() {
  useSignals()
  const app = useApp()
  const reducedMotion = useReducedMotion()
  const area = useHomeChatTransition('welcome')
  const launcher = app.registry.optional(composerLauncherService)
  const [intro, setIntro] = useState(false)
  const [sweep, setSweep] = useState(false)
  const settle = useCallback(() => setSweep(true), [])
  const finishIntro = useCallback(() => setIntro(false), [])
  const skipIntro = useCallback(() => {
    setIntro(false)
    setSweep(false)
  }, [])
  useLayoutEffect(() => {
    if (launcher?.takeIntro() && !reducedMotion) setIntro(true)
    if (reducedMotion) skipIntro()
  }, [launcher, reducedMotion, skipIntro])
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
  const [projectActivity, setProjectActivity] = useState<ProjectActivity>()
  const creating = useRef<number>(undefined)
  const column = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const prompt = useComposerPrompt(firstPromptKey())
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
      prompt.field.current?.focus()
      sessions.clearHomeFocus()
    })
    return () => cancelAnimationFrame(frame)
  }, [sessions, homeChat, collapsed, signedIn, busy, prompt.field])
  useLayoutEffect(
    () => launcher?.attach(() => prompt.field.current?.focus()),
    [launcher, prompt.field]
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

  function askForProject() {
    const commands = app.commands
    const state = commands.actor.getSnapshot()
    if (!state.matches('Closed')) return
    const command = state.context.commands.find(
      (candidate) => commandKey(candidate) === 'projects:Create project'
    )
    const name = command?.args?.name
    if (!command || name?.inputType !== 'string')
      return new Error('The Create project command is unavailable.')

    // Use the normal command form, but open the result as a Home preview.
    const details = Promise.withResolvers<
      ProjectsCommandSchema['Create project'] | undefined
    >()
    commands.send({ type: 'Open' })
    const subscription = commands.actor.subscribe((snapshot) => {
      if (snapshot.matches('Closed')) {
        subscription.unsubscribe()
        details.resolve(undefined)
      }
    })
    commands.send({
      type: 'Select command',
      data: {
        command: {
          ...command,
          commandBarAnchor: container,
          args: {
            ...command.args,
            name: { ...name, defaultValue: '', validation: validateTitle },
          },
          onSubmit(record) {
            if (typeof record?.name !== 'string') return
            details.resolve({
              name: record.name.trim(),
              libraryId:
                typeof record.libraryId === 'string'
                  ? record.libraryId
                  : undefined,
              units: baseUnitsUnion.find((unit) => unit === record.units),
            })
          },
        },
      },
    })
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
    if (details instanceof Error) {
      showError(details.message)
      return false
    }

    const targets = app.getCreateProjectLibraryTargets()
    const target = details.libraryId
      ? targets.find((t) => t.library.id === details.libraryId)
      : targets[0]
    if (!target) {
      showError('The selected project library is no longer available.')
      return false
    }

    creating.current = revision
    setProjectActivity({
      revision,
      kind: 'working',
      message: 'Creating project…',
    })
    let discard: (() => void) | undefined
    let opened = false
    try {
      await loadProjectChat()
      if (!isCurrent()) return false
      const title = details.name
      const units =
        details.units ??
        app.settings.current.peek().modeling.defaultUnit.getFallback('project')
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
        showError('Could not create the project. Your prompt is still here.')
        return false
      }
      if (!isCurrent()) return false
      const ref =
        target.library.type === CLOUD_PROJECT_LIBRARY_TYPE &&
        project.cloudProjectId
          ? { kind: 'cloud' as const, id: project.cloudProjectId }
          : { kind: 'local' as const, path: project.path }
      discard = handoff.store(project.path, {
        text,
        mode,
        attachments,
      })
      opened = await navigation.openNewProject(ref)
      if (!opened) discard()
      return opened
    } catch (cause) {
      err(cause)
      discard?.()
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
    <div
      ref={area}
      data-zookeeper-home="welcome"
      className={styles.area}
      onFocusCapture={skipIntro}
      onPointerDownCapture={skipIntro}
    >
      {intro && !activity && !reducedMotion && (
        <ComposerLogo
          column={column}
          onSettle={settle}
          onFinish={finishIntro}
        />
      )}
      <div
        ref={column}
        data-zookeeper-column=""
        className={styles.conversation}
      >
        <div className={styles.welcomeScroll}>
          <div className={styles.welcome} data-busy={!!activity || undefined}>
            <ZookeeperConversationWelcome variant="global" prompt={prompt} />
          </div>
          {activity && (
            <section
              aria-label="Zookeeper activity"
              className="absolute inset-0 flex items-end overflow-y-auto px-2 text-xs text-2"
            >
              <p
                role={busy ? 'status' : 'alert'}
                className="flex items-center gap-2"
              >
                {busy && (
                  <Spinner
                    aria-hidden="true"
                    className={`size-3 shrink-0 text-chat ${reducedMotion ? '[&>circle]:animate-none' : ''}`}
                  />
                )}
                {activity.message}
              </p>
            </section>
          )}
        </div>
        <ZookeeperConversationInput
          className={styles.input}
          composerBoxRef={container}
          prompt={prompt}
          composer={{
            autoFocus: false,
            onNewChat: navigation.newChat,
            home: true,
            onIntroSweepEnd: sweep ? skipIntro : undefined,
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
