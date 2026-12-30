import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { ComposerLogo } from '@src/lib/zookeeper/components/ComposerLogo'
import {
  ReduceMotionContext,
  useReducedMotion,
} from '@src/lib/settings/ReduceMotionContext'
import {
  createProjectForm,
  createProjectInLibrary,
  type ProjectDetails,
} from '@src/lib/homeProjects/createProject'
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
import { DEFAULT_PROJECT_NAME } from '@src/lib/constants'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import {
  ZookeeperAnnouncements,
  ZookeeperGreeting,
} from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import { loadProjectChat } from '@src/lib/zookeeper/components/ProjectChat'
import styles from './Composer.module.css'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import { useComposerPrompt } from '@src/lib/zookeeper/components/composerDraft'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { ZookeeperConversationInput } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { useHomeChatTransition } from '@src/lib/zookeeper/components/useHomeChatTransition'
import {
  composerLauncherService,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/lib/navigation/registry/contract'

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
    if (!sessions) return
    const leave = sessions.attachHome(firstPromptKey(), discardDictation)
    // The previous tab releases its blank draft when its composer unmounts.
    if (navigation.inDesignDraft) {
      sessions.startHomeChat()
      sessions.startDraft()
    }
    return leave
  }, [sessions, navigation.inDesignDraft])
  const tabs = app.registry.optional(workspaceTabsService)
  const layout = tabs?.selection.value?.arrangement.get()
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
  const heading = useRef<HTMLHeadingElement>(null)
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
    () =>
      launcher?.attach(() => {
        const input = prompt.field.current
        if (!input?.checkVisibility({ visibilityProperty: true })) return false
        input.focus()
        return document.activeElement === input
      }),
    [launcher, prompt.field]
  )

  const discovery =
    app.registry.optional(zookeeperHomeService)?.reasoningModes?.value
  const modes = discovery?.current.value
  function handleInteraction() {
    skipIntro()
    if (signedIn) discovery?.loadFromHome(app.auth.token.peek() ?? '')
  }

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
    const from = router.selection.peek()
    const token = app.auth.token.peek()
    // A newer visit can be loading while Home is still the visible route.
    const latest = tabs?.beginVisit()
    router.cancelPending()
    const sameComposer = () =>
      handoff.homeChat.peek().revision === revision &&
      router.selection.peek() === from &&
      app.auth.token.peek() === token &&
      app.auth.isLoggedIn.peek()
    const isCurrent = () => latest?.() !== false && sameComposer()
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
      // Creation may finish even if the newer visit fails and leaves
      // this composer on screen. Point back to the existing project.
      if (!isCurrent()) {
        if (sameComposer())
          setProjectActivity({
            revision,
            kind: 'error',
            message: `Created ${getProjectDisplayName(project)}. Open it from Projects to send your prompt.`,
          })
        return false
      }
      const ref =
        project.address.type === 'cloud'
          ? { kind: 'cloud' as const, id: project.address.projectId }
          : { kind: 'local' as const, path: project.address.path }
      opened = await navigation.openNewProject(ref, {
        projectPath: project.path,
        text,
        mode,
        attachments,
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
    <div
      ref={area}
      data-zookeeper-home="welcome"
      className={styles.area}
      onFocusCapture={handleInteraction}
      onPointerDownCapture={handleInteraction}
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
          <div className={styles.greeting}>
            <div className={styles.welcome} data-busy={!!activity || undefined}>
              <ZookeeperGreeting home heading={heading} />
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
                      className={`${styles.spinner} size-3 shrink-0 text-chat ${reducedMotion ? '[&>circle]:animate-none' : ''}`}
                    />
                  )}
                  {activity.message}
                </p>
              </section>
            )}
          </div>
          <div className={styles.welcome} data-busy={!!activity || undefined}>
            <ZookeeperAnnouncements home heading={heading} />
          </div>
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
          modeScopeKey={signedIn ? app.auth.user.value?.id : undefined}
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
