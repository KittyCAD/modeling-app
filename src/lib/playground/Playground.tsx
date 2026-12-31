import { effect, type ReadonlySignal, signal } from '@preact/signals-core'
import {
  type PlayTools,
  referenceLimits,
} from '@src/lib/playground/agentProtocol'
import {
  kclPrompt,
  type PlaygroundBridge,
  type WorkshopProjects,
  type ZooConnection,
} from '@src/lib/playground/bridge'
import {
  type KeeperProfile,
  temporaryProfile,
} from '@src/lib/playground/keeperAppearance'
import { isChatToggle } from '@src/lib/playground/lookControls'
import PlayChatHistory from '@src/lib/playground/PlayChatHistory'
import PlaygroundMenu, { type Menu } from '@src/lib/playground/PlaygroundMenu'
import PlayIcon from '@src/lib/playground/PlayIcon'
import { pinewaterTools } from '@src/lib/playground/playTools'
import PortalPanel from '@src/lib/playground/PortalPanel'
import {
  isReferenceImage,
  needsPlayerView,
  referenceFromFile,
} from '@src/lib/playground/referenceImages'
import type { openScene } from '@src/lib/playground/scene'
import type {
  PlayerScene,
  PortalRequest,
} from '@src/lib/playground/standalone/remoteScene'
import { worldViewport } from '@src/lib/playground/standalone/worldViewport'
import { type PlayAgent, useKeeper } from '@src/lib/playground/useKeeper'
import { type Activity, initialActivity } from '@src/lib/playground/workbench'
import WorkshopPanel from '@src/lib/playground/WorkshopPanel'
import { type Place, placeLabel, places } from '@src/lib/playground/world'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import css from './Playground.module.css'

type Props = {
  loadDemo?: () => Promise<{ openScene: typeof openScene }>
  profile?: ReadonlySignal<KeeperProfile>
  bridge?: PlaygroundBridge
  workshop?: WorkshopProjects
  studio?: boolean
  title?: string
  zoo?: ZooConnection
}
type Destination = { id: string; from: string }
type Draft = { text: string; images: string[] }

function ElapsedTime({ start }: { start: number }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.floor((now - start) / 1000)
  return (
    <span className={css.elapsed} aria-hidden="true">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

export default function Playground(props: Props) {
  const [guest] = useState(() => signal(temporaryProfile()))
  const [selection, selectAgent] = useState<PlayAgent>()
  const agent = selection ?? (props.studio ? props.zoo?.agent : undefined)
  const [destination, setDestination] = useState<Destination>()
  const returnView = useRef<unknown>(undefined)
  const [drafts] = useState(() => new Map<string, Draft>())
  const [selections] = useState(() => new Map<string, string | null>())
  const navigate = useCallback(
    (id: string | null, from: string, view?: unknown) => {
      if (id) returnView.current = view
      setDestination(id ? { id, from } : undefined)
    },
    []
  )
  return (
    <PlaySession
      key={destination?.id ?? ''}
      {...props}
      profile={props.profile ?? guest}
      agent={agent}
      selectAgent={selectAgent}
      destination={destination}
      initialView={destination ? undefined : returnView.current}
      navigate={navigate}
      drafts={drafts}
      selections={selections}
    />
  )
}

function PlaySession({
  loadDemo,
  profile,
  bridge,
  workshop,
  agent,
  selectAgent,
  zoo,
  studio = false,
  title,
  destination,
  initialView,
  navigate,
  drafts,
  selections,
}: Props & {
  profile: ReadonlySignal<KeeperProfile>
  agent?: PlayAgent
  selectAgent: (agent: PlayAgent) => void
  destination?: Destination
  initialView?: unknown
  navigate: (id: string | null, from: string, view?: unknown) => void
  drafts: Map<string, Draft>
  selections: Map<string, string | null>
}) {
  const [resumeId] = useState(() => selections.get(destination?.id ?? ''))
  const game = useRef<PlayerScene>(undefined)
  const viewport = useRef<ReturnType<typeof worldViewport>>(undefined)
  const keeper = useKeeper(
    bridge,
    studio,
    destination?.id,
    resumeId,
    () => game.current?.bench,
    () => viewport.current,
    agent,
    () => (game.current?.hasKeeper ? profile.peek() : undefined)
  )
  const { hosted } = keeper
  const projectName =
    (destination
      ? keeper.revision?.project?.name
      : title || keeper.revision?.project?.name) ||
    (studio ? 'Play project' : 'Pinewater Lake')
  const [historyOpen, setHistoryOpen] = useState(false)
  const draftKey = JSON.stringify([destination?.id, keeper.chatId])
  const [draft, setDraft] = useState<Draft>({ text: '', images: [] })
  const references = draft.images
  const [waiting, setWaiting] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [referenceIssue, setReferenceIssue] = useState('')
  useLayoutEffect(() => {
    setDraft(drafts.get(draftKey) ?? { text: '', images: [] })
    setReferenceIssue('')
  }, [draftKey, drafts])
  // Auth and organization membership can resolve separately. Pin the agent
  // when drafting starts, before an account change could reroute a message.
  function pinAgent() {
    if (zoo) selectAgent(agent ?? 'codex')
  }
  function updateDraft(next: Draft) {
    if (!draft.text && next.text) pinAgent()
    if (next.text || next.images.length) drafts.set(draftKey, next)
    else drafts.delete(draftKey)
    setDraft(next)
  }
  useEffect(() => {
    if (!bridge) document.title = projectName + ' · Zoo Play'
  }, [bridge, projectName])
  const switchingBlocked = !!(
    keeper.queue.length ||
    keeper.busy ||
    keeper.reloading ||
    keeper.review ||
    keeper.chatBusy ||
    preparing
  )
  const portal = useRef<(id: string | null, view?: unknown) => void>(() => {})
  useLayoutEffect(() => {
    portal.current = (id, view) => {
      // A destination can only return to the project it came from.
      if (destination ? id !== null : id === null) return
      if (switchingBlocked) {
        setWaiting(true)
        return
      }
      selections.set(destination?.id ?? '', keeper.chatId ?? null)
      navigate(id, projectName, view)
    }
    if (!switchingBlocked) setWaiting(false)
  }, [
    projectName,
    destination,
    switchingBlocked,
    navigate,
    selections,
    keeper.chatId,
  ])
  const {
    revision,
    setWorldError,
    fromDisk,
    runningVersion,
    setRunningVersion,
  } = keeper
  const replacing =
    runningVersion !== undefined && runningVersion !== revision?.version
  const connected = keeper.connection === 'connected'
  const checking = keeper.connection === 'checking'
  const expired = !!hosted && hosted !== zoo?.agent
  const status = hosted
    ? expired
      ? 'Reconnect Zoo'
      : 'Zoo'
    : connected
      ? 'Codex'
      : checking
        ? 'Checking…'
        : keeper.connection === 'signedOut'
          ? 'Sign in'
          : 'Local'
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const returnToLook = useRef(false)
  const frame = useRef<HTMLDivElement>(null)
  const [worldStyle, setWorldStyle] = useState('')
  const [activity, setActivity] = useState(initialActivity)
  const [portrait, setPortrait] = useState<string>()
  const [location, setLocation] = useState('')
  const [benchNearby, setBenchNearby] = useState(false)
  const [benchOpen, showBench] = useState<boolean | string>(false)
  const station = typeof benchOpen === 'string' ? benchOpen : undefined
  const [benchScene, setBenchScene] = useState<PlayerScene>()
  const projects = destination ? undefined : workshop?.portals
  const [portalRequest, setPortalRequest] = useState<PortalRequest>()
  const inWorkshop =
    !destination && (station || location === placeLabel('Workshop'))
  const [tools, setTools] = useState<PlayTools>(studio ? {} : pinewaterTools)
  const [menu, setMenu] = useState<Menu>()
  const [chatting, setChatting] = useState(false)
  const [sent, setSent] = useState('')
  const [power, setPower] = useState(90)
  const [error, setError] = useState(false)
  const [showResult, setShowResult] = useState(false)
  const [hidden, setHidden] = useState(true)
  const [looking, setLooking] = useState(false)
  const [ready, setReady] = useState(false)
  const [canPause, setCanPause] = useState(false)
  const [paused, setPaused] = useState(false)
  const [docked, setDocked] = useState(false)
  useLayoutEffect(() => {
    const element = root.current
    if (!studio || !bridge || !element) return
    function layout() {
      setDocked(
        !!element &&
          element.clientWidth >= 680 &&
          document.fullscreenElement !== element
      )
    }
    const observer = new ResizeObserver(layout)
    observer.observe(element)
    document.addEventListener('fullscreenchange', layout)
    layout()
    return () => {
      observer.disconnect()
      document.removeEventListener('fullscreenchange', layout)
    }
  }, [bridge, studio])
  const { items, selected, playing } = activity

  useLayoutEffect(() => {
    viewport.current?.setChatOpen(chatting)
    if (chatting && !menu && !historyOpen)
      input.current?.focus({ preventScroll: true })
  }, [chatting, menu, historyOpen])
  useLayoutEffect(() => {
    if (chatting && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [
    chatting,
    keeper.log,
    keeper.review,
    keeper.message,
    keeper.progress,
    keeper.busy,
    keeper.currentPrompt,
    keeper.queue,
    sent,
    historyOpen,
    menu,
    playing,
  ])
  useEffect(() => {
    const activityChanged = (state: Activity) => {
      setActivity(state)
      setShowResult(!!state.message)
      setHidden(!state.message)
    }
    const chat = (restore = false) => {
      showBench(false)
      returnToLook.current = restore
      setMenu(undefined)
      setHistoryOpen(false)
      setChatting(true)
    }
    if (studio) {
      if (!frame.current) return
      let detach: (() => void) | undefined
      const manager = worldViewport(
        frame.current,
        {
          portal: (id, view) => portal.current(id, view),
          projectPortal: projects
            ? (request) => {
                if (!bridge?.isCurrent?.()) return
                setPortalRequest((current) => current ?? request)
              }
            : undefined,
          portrait: setPortrait,
          activity: activityChanged,
          location: setLocation,
          benchNearby: (nearby) => {
            setBenchNearby(nearby)
            if (!nearby) showBench((open) => (open === true ? false : open))
          },
          inspectBench: (station) => showBench(station ?? true),
          chat,
          looking: setLooking,
          suspend: () => {
            setPortalRequest(undefined)
            detach?.()
            detach = undefined
            game.current = undefined
            setCanPause(false)
            setLooking(false)
          },
          ready: (instance, shown) => {
            showBench(false)
            setPortalRequest(undefined)
            if (game.current !== instance) {
              detach?.()
              detach = bridge?.attach(instance.bench, (station) => {
                if (station && !destination) {
                  instance.visit(station)
                  return
                }
                if (
                  !destination &&
                  shown.tools?.travel?.some((place) => place.id === 'Workshop')
                ) {
                  instance.visit('Workshop')
                }
              })
              setCanPause(!!instance.pause)
              setPaused(false)
            }
            if (projects) {
              for (const id of instance.portalIds ?? []) {
                const suggested = shown.tools?.portalProjects?.[id]
                instance.setPortal?.(id, !!projects.load(id, suggested))
              }
            }
            game.current = instance
            setBenchScene(instance)
            setRunningVersion(shown.version)
            setWorldError('')
            setTools(shown.tools ?? {})
            setMenu((current) =>
              current === 'travel' || current === 'objects'
                ? undefined
                : current
            )
            setWorldStyle(shown.style)
            setReady(true)
          },
          resume: () => {
            showBench(false)
            setMenu(undefined)
            setChatting(false)
          },
          fault: (message) => {
            setWorldError(message)
            setReady(true)
          },
        },
        initialView
      )
      viewport.current = manager
      const stop = effect(() =>
        manager.setAppearance(profile.value.appearance.value)
      )
      return () => {
        stop()
        viewport.current = undefined
        game.current = undefined
        detach?.()
        manager.close()
      }
    }
    const element = canvas.current
    if (!element || !loadDemo) return
    // The read-only demo is the only host-side scene. Editable worlds load
    // their rig and renderer in the sandbox, never in this workspace.
    let disposed = false
    let cleanup: (() => void) | undefined
    void loadDemo()
      .then(({ openScene }) => {
        if (disposed) return
        const instance = openScene(
          element,
          bridge?.projectId ?? 'preview',
          activityChanged,
          setLocation,
          chat,
          setLooking,
          () => setReady(true),
          undefined,
          undefined,
          () => showBench(true),
          setBenchNearby
        )
        game.current = {
          ...instance,
          visit: (place) => {
            if (Object.hasOwn(places, place)) instance.visit(place as Place)
          },
          focus: () => element.focus({ preventScroll: true }),
        }
        setBenchScene(game.current)
        const stop = effect(() =>
          instance.setAppearance(profile.value.appearance.value)
        )
        const detach = bridge?.attach(instance.bench)
        if (!bridge) element.focus({ preventScroll: true })
        cleanup = () => {
          stop()
          detach?.()
          game.current = undefined
          instance.close()
        }
      })
      .catch((reason: unknown) => {
        if (disposed) return
        console.error('Playground could not start', reason)
        setError(true)
      })
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [
    bridge,
    studio,
    loadDemo,
    profile,
    setWorldError,
    setRunningVersion,
    initialView,
    destination,
    projects,
  ])
  useEffect(() => {
    if (studio && revision)
      void viewport.current?.show(revision, fromDisk ? 'reload' : 'update')
  }, [bridge, studio, revision, fromDisk])
  useEffect(() => {
    if (!activity.message || activity.playing) return
    const timer = setTimeout(() => setShowResult(false), 8400)
    return () => clearTimeout(timer)
  }, [activity])

  function resume() {
    showBench(false)
    setMenu(undefined)
    setChatting(false)
    game.current?.focus()
  }
  function toggleChat() {
    showBench(false)
    if (chatting) {
      resume()
      if (returnToLook.current) game.current?.resumeLook()
      returnToLook.current = false
    } else {
      returnToLook.current = false
      setMenu(undefined)
      setHistoryOpen(false)
      setChatting(true)
    }
  }
  function closeMenu() {
    if (chatting) setMenu(undefined)
    else resume()
  }
  function toggle(next: Menu) {
    showBench(false)
    if (menu === next) closeMenu()
    else setMenu(next)
  }
  function request(text: string) {
    keeper.cancel()
    resume()
    void game.current?.bench.execute(text)
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void root.current?.requestFullscreen()
    closeMenu()
  }

  const followingUp =
    studio && connected && !!(keeper.currentPrompt || keeper.queue.length)
  const disabled =
    !ready ||
    expired ||
    playing ||
    preparing ||
    checking ||
    (switchingBlocked && !followingUp)
  const canAttach = studio && connected
  const canSteer = (text: string) =>
    keeper.canSteer &&
    !expired &&
    !!text.trim() &&
    keeper.currentPrompt.length + 2 + text.trim().length <= 4000
  const steerDraft = canSteer(draft.text) && !references.length && !disabled
  function sendMessage(steer = false) {
    if (!input.current || (!game.current && !revision) || disabled) return
    const prompt = input.current.value.trim()
    if (!prompt) return
    if (steer) {
      if (!steerDraft || !keeper.steer(prompt)) return
    } else {
      if (!studio || !connected) setSent(prompt)
      void keeper
        .submit(prompt, game.current?.bench, canAttach ? references : undefined)
        .finally(() => setSent(''))
    }
    setShowResult(false)
    input.current.focus({ preventScroll: true })
    updateDraft({ text: '', images: [] })
    setReferenceIssue('')
  }
  const full = references.length >= referenceLimits.count
  async function attach(files?: File[]) {
    if (!canAttach || disabled) return
    pinAgent()
    setReferenceIssue('')
    input.current?.focus({ preventScroll: true })
    if (references.length + (files?.length ?? 1) > referenceLimits.count) {
      setReferenceIssue(
        'Attach up to ' + String(referenceLimits.count) + ' images at a time.'
      )
      return
    }
    setPreparing(true)
    const issue = files
      ? 'Could not add the images. Try smaller PNG, JPEG or WebP files.'
      : 'Could not capture this view. Try again or paste an image.'
    try {
      const added: string[] = []
      if (files) {
        for (const file of files) added.push(await referenceFromFile(file))
      } else {
        added.push((await game.current?.capture?.()) ?? '')
      }
      if (added.every(isReferenceImage))
        updateDraft({ ...draft, images: [...references, ...added] })
      else setReferenceIssue(issue)
    } catch {
      setReferenceIssue(issue)
    } finally {
      setPreparing(false)
    }
  }
  const pending =
    keeper.currentPrompt || (keeper.busy === 'turn' || playing ? sent : '')
  const Header = docked ? AreaMenu : Fragment
  if (error)
    return (
      <div className={css.error}>
        The 3D world could not start. Enable WebGL 2 and reload this page.
      </div>
    )
  return (
    <div
      ref={root}
      role="application"
      aria-label="Zoo Playground"
      aria-busy={!ready}
      data-playground=""
      data-docked={docked}
      className={css.world}
      onKeyDown={(e) => {
        if (portalRequest) return
        if (isChatToggle(e)) {
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) toggleChat()
          return
        }
        if (e.key === 'Escape') {
          if (menu) return closeMenu()
          if (chatting && historyOpen) return setHistoryOpen(false)
          keeper.cancel()
          resume()
          setShowResult(false)
        }
      }}
    >
      {portalRequest && projects && (
        <PortalPanel
          request={portalRequest}
          suggested={tools.portalProjects?.[portalRequest.id]}
          projects={projects}
          blocked={switchingBlocked}
          close={(saved) => {
            setPortalRequest(undefined)
            if (saved) {
              game.current?.setPortal?.(
                portalRequest.id,
                saved.linked,
                saved.name
              )
            }
            game.current?.focus()
          }}
        />
      )}
      <Header {...(docked ? { persistent: true } : {})}>
        <div className={docked ? css.world + ' ' + css.docked : css.inline}>
          <nav
            className={css.toolbar}
            aria-label="Playground tools"
            data-hud="toolbar"
          >
            {!bridge && (
              <span className={css.logo} aria-label="Zoo" role="img" />
            )}
            {!bridge && (
              <span className={css.mode}>
                <PlayIcon name="play" />
                Play
              </span>
            )}
            {destination && (
              <button
                aria-label={'Back to ' + destination.from}
                title={'Back to ' + destination.from}
                disabled={switchingBlocked}
                onClick={() => portal.current(null)}
              >
                <PlayIcon name="back" />
                <span>{destination.from}</span>
              </button>
            )}
            {destination && <div className={css.divider} />}
            {(!docked || destination) && (
              <strong className={css.project} title={projectName}>
                {projectName}
              </strong>
            )}
            {revision && (
              <button
                className={css.version}
                aria-label="World history"
                title={
                  replacing
                    ? `Playing v${runningVersion} · Saved v${revision.version}`
                    : 'World history'
                }
                aria-expanded={menu === 'versions'}
                onClick={() => toggle('versions')}
              >
                <PlayIcon name="history" />
                {runningVersion !== undefined
                  ? `v${runningVersion}`
                  : `Saved v${revision.version}`}
                {replacing && !keeper.worldError && ` → v${revision.version}`}
              </button>
            )}
            <div className={css.spacer} />
            {studio && (
              <div
                className={css.playback}
                role="group"
                aria-label="Game playback"
              >
                {canPause && (
                  <button
                    type="button"
                    aria-pressed={paused}
                    onClick={() => {
                      game.current?.pause?.(!paused)
                      setPaused(!paused)
                      if (paused) resume()
                    }}
                  >
                    {paused ? 'Resume' : 'Pause'}
                  </button>
                )}
                <button
                  type="button"
                  title="Start the current game over"
                  disabled={switchingBlocked || !ready || !revision}
                  onClick={() => {
                    if (!revision) return
                    resume()
                    setWorldError('')
                    void viewport.current?.show(revision, 'restart')
                  }}
                >
                  Restart
                </button>
                <button
                  type="button"
                  title="Reload the latest saved version"
                  disabled={switchingBlocked}
                  onClick={() => {
                    resume()
                    keeper.reload()
                  }}
                >
                  Reload
                </button>
              </div>
            )}
            {!!tools.travel?.length && (
              <button
                title="Travel"
                aria-label="Travel"
                aria-expanded={menu === 'travel'}
                onClick={() => toggle('travel')}
              >
                <PlayIcon name="travel" />
                <span>Travel</span>
              </button>
            )}
            {tools.objects && (
              <button
                title="Objects"
                aria-label="Objects"
                aria-expanded={menu === 'objects'}
                onClick={() => toggle('objects')}
              >
                <PlayIcon name="cube" />
                <span>Objects</span>
              </button>
            )}
            <button
              title="Controls and help"
              aria-label="Controls and help"
              aria-expanded={menu === 'help'}
              onClick={() => toggle('help')}
            >
              <PlayIcon name="help" />
            </button>
            {document.fullscreenEnabled && (
              <button
                className={css.fullscreen}
                title="Toggle fullscreen"
                aria-label="Toggle fullscreen"
                onClick={fullscreen}
              >
                <PlayIcon name="full" />
              </button>
            )}
            <div className={css.divider} />
            <button
              title={'Zookeeper connection · ' + status}
              aria-label="Zookeeper connection"
              aria-expanded={menu === 'agent'}
              onClick={() => toggle('agent')}
            >
              <i className={css.dot} data-connected={connected && !expired} />
              <span className={css.provider}>{status}</span>
            </button>
            <button
              className={css.toggle}
              onClick={toggleChat}
              aria-expanded={chatting}
              aria-keyshortcuts="Tab"
              title="Zookeeper · Tab"
              aria-label={
                chatting ? 'Close Zookeeper chat' : 'Open Zookeeper chat'
              }
            >
              <PlayIcon name="spark" />
              <span>Zookeeper</span>
              <kbd>Tab</kbd>
            </button>
          </nav>
        </div>
      </Header>
      <div className={css.content}>
        <div className={css.stage}>
          {studio ? (
            <div className={css.viewport} ref={frame} />
          ) : (
            <canvas
              ref={canvas}
              className={css.viewport}
              tabIndex={0}
              aria-label="Pinewater Lake. Walk with WASD. Click to look around. Tab toggles Zookeeper chat. Escape releases the mouse."
              data-playground-looking={looking}
              onPointerDown={resume}
            />
          )}
          {!bridge && worldStyle && !keeper.worldError && (
            <style>{worldStyle}</style>
          )}
          {looking && <div className={css.reticle} aria-hidden />}
          {inWorkshop && !keeper.worldError && (
            <>
              <WorkshopPanel
                key={station}
                station={station}
                projects={workshop}
                scene={benchScene}
                expanded={
                  !!benchOpen &&
                  !chatting &&
                  !menu &&
                  (!!station || !benchScene?.setBenchMenu || benchNearby)
                }
                close={resume}
                ask={
                  workshop && connected
                    ? (title) => {
                        if (!draft.text && !keeper.review)
                          updateDraft({
                            ...draft,
                            text:
                              'Adapt the workbench and workshop tools for ' +
                              title +
                              '. ',
                          })
                        toggleChat()
                      }
                    : undefined
                }
              />
              {benchNearby && !benchOpen && !chatting && !menu && (
                <button
                  type="button"
                  className={css.focusBench}
                  onClick={() => showBench(true)}
                >
                  <kbd>E</kbd> Use workbench
                </button>
              )}
            </>
          )}

          {!ready && !keeper.worldError && (
            <div className={css.loading} role="status">
              <PlayIcon name="play" /> Opening{' '}
              {studio && !revision ? 'project' : projectName}…
            </div>
          )}
          <div className={css.notices} data-hud="notifications">
            {waiting && (
              <div role="status">
                Finish the current chat action before switching projects.
              </div>
            )}
            {keeper.worldError && (
              <div className={css.reply} role="alert">
                {replacing &&
                  revision &&
                  `Still playing v${runningVersion}. Saved v${revision.version} couldn’t load. `}
                {keeper.worldError}
                <button disabled={switchingBlocked} onClick={keeper.reload}>
                  Retry
                </button>
                {revision && (
                  <button onClick={() => toggle('versions')}>
                    World history
                  </button>
                )}
              </div>
            )}
            {keeper.notice && (
              <div className={css.revision} role="status">
                {keeper.notice}
              </div>
            )}
            {keeper.message && !chatting && (
              <div className={css.reply} role="status">
                {keeper.message}
              </div>
            )}
            {!chatting && showResult && (
              <div className={css.reply} role="status">
                {activity.message}
              </div>
            )}
            {tools.objects &&
              !chatting &&
              !hidden &&
              !keeper.review &&
              items[selected] && (
                <div className={css.turn}>
                  <strong>{items[selected]}</strong>
                  <button disabled={playing} onClick={() => request('test it')}>
                    Zookeeper’s turn
                  </button>
                  <label>
                    <input
                      type="range"
                      min="65"
                      max="125"
                      step="5"
                      value={power}
                      aria-label="Launch power"
                      onChange={(e) => setPower(Number(e.target.value))}
                    />
                    {power}%
                  </label>
                  <button
                    disabled={playing}
                    onClick={() => {
                      resume()
                      void game.current?.bench.play(power / 100)
                    }}
                  >
                    My turn
                  </button>
                  <button
                    aria-label="Hide play controls"
                    onClick={() => {
                      setHidden(true)
                      resume()
                    }}
                  >
                    <PlayIcon name="close" />
                  </button>
                </div>
              )}
            {!activity.saving && (
              <div className={css.reply}>
                Storage unavailable. Objects will last until you leave.
              </div>
            )}

            {!chatting && (keeper.busy || keeper.queue.length > 0) && (
              <button onClick={toggleChat}>
                {keeper.queue[0]?.error
                  ? 'Zookeeper needs a retry'
                  : (keeper.progress?.status ?? 'Zookeeper is working…')}
                {keeper.queue.length > 0 && ` · ${keeper.queue.length} queued`}
              </button>
            )}
          </div>
        </div>
        {chatting && (
          <section
            data-hud="desk"
            data-history={historyOpen}
            className={css.desk}
            aria-label="Zookeeper chat"
          >
            {keeper.chatError && (
              <div className={css.warning} role="alert">
                {keeper.chatError}
              </div>
            )}
            {expired && (
              <button type="button" onClick={() => toggle('agent')}>
                Zoo account changed. Choose a connection to continue.
              </button>
            )}
            {historyOpen ? (
              <PlayChatHistory
                keeper={keeper}
                disabled={switchingBlocked}
                close={() => setHistoryOpen(false)}
              />
            ) : (
              <>
                <div
                  className={css.messages}
                  role="log"
                  aria-label="Conversation with Zookeeper"
                  ref={log}
                >
                  {keeper.log.map(({ prompt, reply }, index) => (
                    <div className={css.exchange} key={index}>
                      <p className={css.player}>{prompt}</p>
                      {reply ? (
                        <p className={css.reply}>{reply}</p>
                      ) : (
                        <p className={css.status}>No reply received</p>
                      )}
                    </div>
                  ))}
                  {pending && <p className={css.player}>{pending}</p>}
                  {playing && <p className={css.reply}>{activity.message}</p>}
                  {keeper.message &&
                    !keeper.log.at(-1)?.reply.startsWith(keeper.message) && (
                      <p className={css.reply} role="status">
                        {keeper.message}
                      </p>
                    )}
                  {keeper.progress?.plan && (
                    <p className={css.reply} role="status">
                      {keeper.progress.plan}
                    </p>
                  )}
                  {keeper.busy && (
                    <div className={css.status}>
                      <span role="status">
                        {keeper.progress?.status ??
                          (keeper.busy === 'turn'
                            ? 'Zookeeper is thinking…'
                            : 'Connecting to Codex…')}
                      </span>
                      {keeper.progress && (
                        <ElapsedTime
                          key={keeper.progress.id}
                          start={keeper.progress.startedAt}
                        />
                      )}
                      <button onClick={keeper.cancel}>Cancel</button>
                    </div>
                  )}
                  {keeper.review && (
                    <div className={css.review}>
                      <strong>
                        {destination
                          ? 'Send to Zoo’s Zookeeper in ' +
                            destination.from +
                            '?'
                          : 'Send to Zoo’s Zookeeper?'}
                      </strong>
                      <p>
                        {kclPrompt(keeper.review.task, keeper.review.prompt)}
                      </p>
                      {hosted && (
                        <p>
                          This starts a separate Zoo request in project chat.
                        </p>
                      )}
                      <button onClick={keeper.cancel}>Cancel</button>
                      <button
                        disabled={expired}
                        onClick={() => void keeper.approve()}
                      >
                        Send to Zoo
                      </button>
                    </div>
                  )}
                </div>
                {keeper.queue.length > 0 && (
                  <section
                    className={css.queue}
                    aria-label="Follow-up messages"
                  >
                    <strong role="status">{keeper.queue.length} queued</strong>
                    {keeper.queue.map((item) => (
                      <div key={item.id}>
                        <span title={item.prompt}>{item.prompt}</span>
                        {!!item.references?.length && <PlayIcon name="image" />}
                        {item.error ? (
                          <button
                            disabled={expired}
                            title={
                              hosted ? 'Retry using Zoo credits' : undefined
                            }
                            onClick={() => keeper.retryQueued(item.id)}
                          >
                            Retry
                          </button>
                        ) : keeper.currentPrompt && !item.references?.length ? (
                          <button
                            title={
                              hosted
                                ? 'Steer the current task using Zoo credits'
                                : 'Apply this follow-up to the current task now'
                            }
                            disabled={!canSteer(item.prompt)}
                            onClick={() => keeper.steer(item.prompt, item.id)}
                          >
                            Steer
                          </button>
                        ) : null}
                        <button
                          aria-label={`Remove queued message: ${item.prompt}`}
                          title="Remove from queue"
                          disabled={keeper.steering}
                          onClick={() => keeper.removeQueued(item.id)}
                        >
                          <PlayIcon name="close" />
                        </button>
                        {item.error && <p role="alert">{item.error}</p>}
                      </div>
                    ))}
                  </section>
                )}
                <form
                  className={css.composer}
                  onPaste={(e) => {
                    if (!canAttach || !e.clipboardData.files.length) return
                    e.preventDefault()
                    void attach(Array.from(e.clipboardData.files))
                  }}
                  onSubmit={(e) => {
                    e.preventDefault()
                    sendMessage()
                  }}
                >
                  {canAttach && (
                    <>
                      <input
                        ref={picker}
                        type="file"
                        multiple
                        hidden
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          if (e.target.files?.length)
                            void attach(Array.from(e.target.files))
                          e.target.value = ''
                        }}
                      />
                      {references.length > 0 && (
                        <div
                          className={css.references}
                          role="group"
                          aria-label="Images for this message"
                        >
                          {references.map((src, i) => (
                            <button
                              key={i}
                              type="button"
                              title="Remove image"
                              aria-label={'Remove image ' + String(i + 1)}
                              onClick={() => {
                                updateDraft({
                                  ...draft,
                                  images: references.filter(
                                    (_, index) => index !== i
                                  ),
                                })
                                setReferenceIssue('')
                                input.current?.focus({ preventScroll: true })
                              }}
                            >
                              <img
                                src={src}
                                alt={'Reference ' + String(i + 1)}
                              />
                              <PlayIcon name="close" />
                            </button>
                          ))}
                        </div>
                      )}
                      {(preparing || referenceIssue) && (
                        <p className={css.referenceStatus} role="status">
                          {preparing ? 'Preparing images…' : referenceIssue}
                        </p>
                      )}
                    </>
                  )}

                  {hosted && !expired && (
                    <span className={css.referenceStatus}>
                      {needsPlayerView(draft.text, references.length) &&
                        (followingUp
                          ? 'Queued messages include the game view when available. '
                          : 'Includes the current game view when available. ')}
                      Messages, steering and retries may use Zoo credits.
                    </span>
                  )}
                  <div className={css.tools}>
                    <textarea
                      ref={input}
                      data-playground-chat=""
                      rows={1}
                      readOnly={
                        preparing ||
                        (studio &&
                          !keeper.chatId &&
                          !!(keeper.busy || keeper.chatBusy))
                      }
                      value={draft.text}
                      onChange={(event) =>
                        updateDraft({ ...draft, text: event.target.value })
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault()
                          if (
                            keeper.currentPrompt &&
                            (event.ctrlKey || event.metaKey)
                          ) {
                            sendMessage(true)
                          } else event.currentTarget.form?.requestSubmit()
                        }
                      }}
                      aria-label={
                        hosted
                          ? 'Ask Zookeeper with Zoo'
                          : connected
                            ? 'Ask Zookeeper with Codex'
                            : 'Playground local command'
                      }
                      autoComplete="off"
                      maxLength={studio ? 4000 : 1000}
                      placeholder={
                        playing
                          ? 'Playtest in progress…'
                          : followingUp
                            ? 'Add a follow-up…'
                            : 'Message Zookeeper…'
                      }
                    />
                    {keeper.currentPrompt && (
                      <button
                        className={css.steer}
                        type="button"
                        title={
                          references.length
                            ? 'Image attachments can be queued'
                            : keeper.currentPrompt.length +
                                  draft.text.trim().length +
                                  2 >
                                4000
                              ? 'This correction is too long. Queue it as a follow-up.'
                              : hosted
                                ? 'Steer the current task using Zoo credits (Ctrl+Enter)'
                                : 'Apply this guidance to the current task now (Ctrl+Enter)'
                        }
                        disabled={!steerDraft}
                        onClick={() => sendMessage(true)}
                      >
                        Steer
                      </button>
                    )}
                    <button
                      className={followingUp ? css.queueButton : css.send}
                      aria-label={
                        followingUp ? 'Queue follow-up' : 'Send to Zookeeper'
                      }
                      title={
                        followingUp
                          ? 'Queue for the next turn (Enter)'
                          : hosted
                            ? 'Send to Zookeeper using Zoo credits (Enter)'
                            : connected
                              ? 'Send to Codex (Enter)'
                              : 'Send local command (Enter)'
                      }
                      disabled={disabled || !draft.text.trim()}
                      type="submit"
                    >
                      {followingUp ? 'Queue' : <PlayIcon name="send" />}
                    </button>
                  </div>
                </form>
              </>
            )}
            <header className={css.header}>
              {portrait ? (
                <img className={css.portrait} src={portrait} alt="" />
              ) : (
                <PlayIcon name="spark" />
              )}
              <strong>{hosted ? 'Zookeeper · Zoo' : 'Zookeeper'}</strong>
              <div className={css.divider} />
              {canAttach && !historyOpen && (
                <>
                  <button
                    type="button"
                    title="Attach reference images or paste into chat"
                    aria-label="Attach reference images"
                    disabled={disabled || full}
                    onClick={() => picker.current?.click()}
                  >
                    <PlayIcon name="image" />
                  </button>
                  <button
                    type="button"
                    title="Attach the current game view"
                    aria-label="Capture game view"
                    disabled={disabled || full}
                    onClick={() => void attach()}
                  >
                    <PlayIcon name="camera" />
                  </button>
                </>
              )}

              {studio && (
                <>
                  <button
                    disabled={preparing}
                    aria-expanded={historyOpen}
                    aria-label="Chat history"
                    title="Chat history"
                    onClick={() => {
                      setHistoryOpen(!historyOpen)
                      setMenu(undefined)
                    }}
                  >
                    <PlayIcon name="history" />
                  </button>
                  <button
                    disabled={switchingBlocked}
                    aria-label="New chat"
                    title="New chat"
                    onClick={() => {
                      keeper.newChat()
                      setHistoryOpen(false)
                      setMenu(undefined)
                      input.current?.focus()
                    }}
                  >
                    <PlayIcon name="plus" />
                  </button>
                </>
              )}
              <div className={css.spacer} />
              <button
                title="Close chat (Tab)"
                aria-label="Close chat"
                onClick={toggleChat}
              >
                <kbd>Tab</kbd> Close
              </button>
            </header>
          </section>
        )}
      </div>
      {menu && (
        <PlaygroundMenu
          menu={menu}
          zoo={zoo}
          selectAgent={selectAgent}
          destination={destination?.id}
          keeper={keeper}
          location={location || projectName}
          tools={tools}
          activity={activity}
          close={closeMenu}
          travel={(place) => {
            game.current?.visit(place)
            setHidden(true)
            setShowResult(false)
            resume()
          }}
          choose={(index) => {
            resume()
            game.current?.bench.choose(index)
          }}
          undo={() => request('undo')}
          fullscreen={fullscreen}
        />
      )}
    </div>
  )
}
