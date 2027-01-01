import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { ComposerLogo } from '@src/lib/zookeeper/components/ComposerLogo'
import {
  ReduceMotionContext,
  useReducedMotion,
} from '@src/lib/settings/ReduceMotionContext'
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
import { useNewProjectChat } from '@src/lib/zookeeper/components/useNewProjectChat'
import { HomeProjectPicker } from '@src/lib/zookeeper/components/HomeProjectPicker'
import {
  ZookeeperAnnouncements,
  ZookeeperGreeting,
} from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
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
  const container = useRef<HTMLDivElement>(null)
  const prompt = useComposerPrompt(firstPromptKey())
  const activity = prompt.draft.projectActivity.value
  const { navigation, start } = useNewProjectChat({
    projectActivity: prompt.draft.projectActivity,
    commandBarAnchor: container,
  })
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
  const heading = useRef<HTMLHeadingElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const homeChat = sessions?.homeChat.value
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
