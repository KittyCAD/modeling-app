import {
  type AgentProgress,
  type AgentRequest,
  type AgentResponse,
  type ChatRequest,
  type ChatSummary,
  type ChatTurn,
  type Exchange,
  type GameRevision,
  isDecision,
  restoreTarget,
  routeDecision,
  type SceneSummary,
} from '@src/lib/playground/agentProtocol'
import type {
  GamePrompt,
  KclTask,
  PlaygroundBridge,
  PlaygroundWorld,
  ZooAgent,
  ZooSteer,
} from '@src/lib/playground/bridge'
import type {
  KeeperAppearancePatch,
  KeeperProfile,
} from '@src/lib/playground/keeperAppearance'
import {
  changeKeeperHair,
  directHairRequest,
  requestedHairChange,
} from '@src/lib/playground/keeperHair'
import { needsPlayerView } from '@src/lib/playground/referenceImages'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type ReportProgress = (update: AgentProgress) => void

async function send(
  request: AgentRequest,
  projectRoot?: string,
  report?: ReportProgress
): Promise<AgentResponse> {
  try {
    if (window.electron?.playgroundCodex) {
      return await window.electron.playgroundCodex(
        projectRoot ? { type: 'project', projectRoot, request } : request,
        report
      )
    }
    if (
      import.meta.env.DEV &&
      /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(window.origin)
    ) {
      const response = await fetch('/__zoo_playground/codex', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zoo-Playground': '1',
        },
        body: JSON.stringify(request),
        redirect: 'error',
        credentials: 'omit',
      })
      if (response.ok) {
        return await response.json()
      }
    }
  } catch {
    return {
      ok: false,
      error: projectRoot
        ? 'Could not reach the Play project. Reopen it and try again.'
        : 'Could not reach the local Codex CLI. Check the connection and retry.',
    }
  }
  return {
    ok: false,
    error:
      'Connect Codex in the desktop app or run npm run playground locally.',
  }
}

type Connection =
  | 'checking'
  | 'local'
  | 'signedOut'
  | 'connected'
  | 'unavailable'
type Review = { task: KclTask; prompt: string; turnId?: string }
type FollowUp = {
  id: string
  prompt: string
  profile?: KeeperProfile
  references?: string[]
  error?: string
}
type DraftViewport = {
  captureView?: (
    projectId: string,
    version: number
  ) => Promise<{ image: string; scene: SceneSummary } | undefined>
  prepare: (
    revision: GameRevision,
    onVisibility: (visible: boolean) => void
  ) => Promise<string>
  discard: () => void
}
type Draft = {
  viewport: DraftViewport
  token: string
  script: string
  ready: boolean
}
type ActiveEdit = FollowUp & {
  turnId: string
  hosted?: AbortController
  steering?: Promise<void>
  cancelling?: boolean
  draft?: Draft
}

function discardDraft(active?: ActiveEdit) {
  if (active?.draft) {
    const { viewport } = active.draft
    active.draft = undefined
    viewport.discard()
  }
}

export type PlayAgent = ZooAgent | 'codex' | 'local'

export function useKeeper(
  bridge?: PlaygroundBridge,
  studio = false,
  destination?: string,
  resume?: string | null,
  readWorld?: () => PlaygroundWorld | undefined,
  getViewport?: () => DraftViewport | undefined,
  agent?: PlayAgent,
  readProfile?: () => KeeperProfile | undefined
) {
  const zoo = typeof agent === 'object' ? agent : undefined
  const projectRoot = bridge?.projectRoot
  const host = useCallback(
    (request: AgentRequest, report?: ReportProgress) =>
      send(
        destination
          ? { type: 'destination', path: [destination], request }
          : request,
        projectRoot,
        report
      ),
    [projectRoot, destination]
  )
  const [world, setWorld] = useState<{
    revision: GameRevision
    fromDisk: boolean
  }>()
  const revision = world?.revision
  const [runningVersion, setRunningVersion] = useState<number>()
  const [progress, setProgress] = useState<
    AgentProgress & { startedAt: number }
  >()
  const [reloadKey, setReloadKey] = useState(0)
  const [reloading, setReloading] = useState(false)
  const [notice, setNotice] =
    useState<Pick<GameRevision, 'version' | 'summary'>>()
  const [worldError, setWorldError] = useState('')
  useEffect(() => {
    if (!studio) {
      return
    }
    let mounted = true
    void host({ type: 'world' }).then((response) => {
      if (!mounted) {
        return
      }
      if (response.ok && response.type === 'world' && response.revision) {
        setWorldError('')
        setWorld({ revision: response.revision, fromDisk: true })
      } else {
        setWorldError(
          !response.ok ? response.error : 'Could not load the world repository.'
        )
      }
      setReloading(false)
    })
    return () => {
      mounted = false
    }
  }, [studio, host, reloadKey])
  useEffect(() => {
    if (!notice || runningVersion !== notice.version) {
      return
    }
    const timeout = setTimeout(() => setNotice(undefined), 9000)
    return () => clearTimeout(timeout)
  }, [notice, runningVersion])
  const [codexConnection, setConnection] = useState<Connection>('checking')
  const connection = zoo
    ? 'connected'
    : agent === 'local'
      ? 'local'
      : codexConnection
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState<'login' | 'turn'>()
  const [queue, setQueue] = useState<FollowUp[]>([])
  const [currentPrompt, setCurrentPrompt] = useState('')
  const [steering, setSteering] = useState(false)
  const [zooSteer, setZooSteer] = useState<ZooSteer>()
  const edit = useRef<ActiveEdit>(undefined)
  const [message, setMessage] = useState('')
  const [review, setReview] = useState<Review>()
  const pending = useRef<string>(undefined)
  const history = useRef<Exchange[]>([])
  // Local commands are visible in the panel but stay out of agent context.
  const [log, setLog] = useState<(Exchange & { turnId?: string })[]>([])
  // The active prompt, failed queue item and CAD review have their own UI.
  const activeTurn = edit.current?.turnId
  const visibleLog = useMemo(
    () =>
      log.filter(
        ({ turnId }) =>
          !turnId ||
          (turnId !== activeTurn &&
            turnId !== review?.turnId &&
            !queue.some((item) => item.id === turnId))
      ),
    [log, activeTurn, review, queue]
  )
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chatId, setChatId] = useState<string>()
  const [chatBusy, setChatBusy] = useState(studio)
  const [chatError, setChatError] = useState('')
  const writing = useRef(false)
  const chatGeneration = useRef(0)
  const activeChat = useRef<string>(undefined)
  const selectChat = useCallback((id?: string, turns: ChatTurn[] = []) => {
    activeChat.current = id
    setChatId(id)
    setMessage('')
    setChatError('')
    setLog(turns.map(({ prompt, reply }) => ({ prompt, reply })))
    history.current = turns
      .filter((t) => t.includeInContext)
      .slice(-12)
      .map(({ prompt, reply }) => ({ prompt, reply }))
  }, [])
  const chatRequest = useCallback(
    async (request: ChatRequest) => {
      const token = ++chatGeneration.current
      writing.current = true
      setChatBusy(true)
      const response = await host(request)
      if (token !== chatGeneration.current) {
        return false
      }
      setChatBusy(false)
      writing.current = false
      if (!response.ok || response.type !== 'chat') {
        setChatError(
          response.ok ? 'Could not access the chat archive.' : response.error
        )
        return false
      }
      setChats(response.chats)
      if (request.action === 'open' || request.action === 'list') {
        selectChat(response.conversation?.id, response.conversation?.turns)
      } else if (request.action === 'archive' && request.archived) {
        if (request.chatId === activeChat.current) {
          selectChat()
        }
      }
      setChatError(response.warning ?? '')
      return true
    },
    [host, selectChat]
  )
  const invalidateChat = useCallback(() => {
    chatGeneration.current++
    writing.current = false
  }, [])
  useEffect(() => {
    setChats([])
    selectChat()
    setChatBusy(studio)
    if (studio) {
      void chatRequest({ type: 'chat', action: 'list', resume })
    }
    return invalidateChat
  }, [chatRequest, selectChat, studio, resume, invalidateChat])

  function newChat() {
    if (writing.current || pending.current || review || queue.length) {
      return
    }
    selectChat()
  }
  async function openChat(id: string) {
    if (writing.current || pending.current || review || queue.length) {
      return false
    }
    return chatRequest({ type: 'chat', action: 'open', chatId: id })
  }
  async function archiveChat(id: string, archived: boolean) {
    if (writing.current || pending.current || review || queue.length) {
      return false
    }
    return chatRequest({
      type: 'chat',
      action: 'archive',
      chatId: id,
      archived,
    })
  }
  // Keep the originating conversation selected until a scene or KCL command
  // finishes. A project switch invalidates the result before it can be recorded.
  async function runCommand(command: () => Promise<string>) {
    const token = chatGeneration.current
    writing.current = true
    setChatBusy(true)
    try {
      const result = await command()
      if (token === chatGeneration.current) {
        return result
      }
    } finally {
      if (token === chatGeneration.current) {
        writing.current = false
        setChatBusy(false)
      }
    }
  }
  function savePrompt({ turnId, prompt }: ActiveEdit) {
    if (!activeChat.current) return
    setLog((items) => [
      ...items.filter((item) => item.turnId !== turnId),
      { turnId, prompt, reply: '' },
    ])
    void chatRequest({
      type: 'chat',
      action: 'append',
      chatId: activeChat.current,
      turn: { turnId, prompt, reply: '', includeInContext: false },
    })
  }
  async function record(
    exchange: Exchange,
    includeInContext = true,
    turnId?: string
  ) {
    setLog((items) =>
      studio
        ? [
            ...items.filter((item) => !turnId || item.turnId !== turnId),
            exchange,
          ]
        : [...items, exchange].slice(-12)
    )
    if (includeInContext) {
      history.current = [...history.current, exchange].slice(studio ? -12 : -4)
    }
    if (!studio) {
      return
    }
    const id = activeChat.current ?? crypto.randomUUID()
    activeChat.current = id
    setChatId(id)
    await chatRequest({
      type: 'chat',
      action: 'append',
      chatId: id,
      turn: { ...exchange, includeInContext, turnId },
    })
  }

  function cancel() {
    const id = pending.current
    const active = edit.current
    if (active && active.id === id) {
      if (active.cancelling) return
      active.cancelling = true
      active.hosted?.abort()
      discardDraft(active)
      setProgress((last) => last && { ...last, status: 'Cancelling…' })
      // Wait for the edit to release its draft before starting another turn.
      void host({ type: 'cancel', id: active.id })
      return
    }
    if (id) {
      void host({ type: 'cancel', id }).then((reply) => {
        // If publishing already started, keep the displayed game in sync with Git.
        if (reply.ok && reply.type === 'world' && reply.revision) {
          publish(reply.revision)
        }
      })
    }
    pending.current = undefined
    setBusy(undefined)
    setProgress(undefined)
    setReview(undefined)
    setMessage('')
  }
  function publish(next: GameRevision) {
    setWorldError('')
    setWorld({ revision: next, fromDisk: false })
    setNotice({ version: next.version, summary: next.summary })
  }
  const updateAccount = useCallback((reply: AgentResponse) => {
    if (!reply.ok) {
      setConnection('unavailable')
      setProblem(reply.error)
    } else if (reply.type === 'status') {
      setConnection(reply.signedIn ? 'connected' : 'signedOut')
      setProblem('')
    }
  }, [])
  useEffect(() => {
    let mounted = true
    setProgress(undefined)
    setQueue([])
    setCurrentPrompt('')
    setSteering(false)
    setZooSteer(undefined)
    setBusy(undefined)
    setRunningVersion(undefined)
    setNotice(undefined)
    // Let the desktop registry finish activating the plugin before checking IPC.
    const start = setTimeout(() => {
      void host({ type: 'status' }).then((result) => {
        if (mounted) {
          updateAccount(result)
        }
      })
    }, 100)
    return () => {
      mounted = false
      clearTimeout(start)
      edit.current?.hosted?.abort()
      if (pending.current) {
        void host({ type: 'cancel', id: pending.current })
      }
      pending.current = undefined
      discardDraft(edit.current)
      edit.current = undefined
      history.current = []
    }
  }, [host, updateAccount])

  useEffect(() => {
    if (!message) {
      return
    }
    const timer = setTimeout(() => setMessage(''), 16000)
    return () => clearTimeout(timer)
  }, [message])
  async function connect() {
    if (busy) {
      return
    }
    const id = crypto.randomUUID()
    pending.current = id
    setBusy('login')
    const reply = await host(
      codexConnection === 'signedOut'
        ? { type: 'login', id }
        : { type: 'status' }
    )
    if (pending.current !== id) {
      return
    }
    pending.current = undefined
    setBusy(undefined)
    updateAccount(reply)
  }
  function removeQueued(id: string) {
    setQueue((items) => items.filter((item) => item.id !== id))
  }
  function retryQueued(id: string) {
    setQueue((items) =>
      items.map((item) =>
        item.id === id ? { ...item, error: undefined } : item
      )
    )
  }
  function steer(prompt: string, queuedId?: string) {
    const active = edit.current
    if (
      !active ||
      active.cancelling ||
      active.steering ||
      !prompt.trim() ||
      active.prompt.length + 2 + prompt.length > 4000
    )
      return false
    function accepted(turn: ActiveEdit) {
      turn.prompt += '\n\n' + prompt
      setCurrentPrompt(turn.prompt)
      savePrompt(turn)
      if (queuedId) removeQueued(queuedId)
    }
    if (active.hosted) {
      if (!zooSteer?.(prompt)) return false
      accepted(active)
      return true
    }
    setSteering(true)
    // If publication wins this race, keep the correction as a follow-up.
    const id = queuedId ?? crypto.randomUUID()
    const draft = active.draft
    active.steering = host({ type: 'steer', id: active.id, prompt }).then(
      (reply) => {
        if (edit.current !== active) return
        if (reply.ok && reply.type === 'steered' && !active.cancelling) {
          if (active.draft === draft) {
            discardDraft(active)
          }
          accepted(active)
        } else if (!queuedId) {
          setQueue((items) => [
            { id, prompt, profile: active.profile },
            ...items,
          ])
        }
        active.steering = undefined
        setSteering(false)
      }
    )
    return true
  }
  function gameContext(scene?: SceneSummary) {
    return JSON.stringify({
      runtimeError: worldError,
      savedVersion: revision?.version,
      runningVersion,
      scene,
    }).slice(0, 12000)
  }
  async function hostedDesign(
    agent: ZooAgent,
    projectId: string | undefined,
    request: GamePrompt,
    signal: AbortSignal,
    report: ReportProgress
  ): Promise<AgentResponse> {
    const { id, version, prompt, stage } = request
    const target = restoreTarget(prompt, version)
    const current = () =>
      !signal.aborted &&
      pending.current === id &&
      agent.current() &&
      !!bridge?.isCurrent?.()
    const stale = {
      ok: false,
      error:
        'Return to the original game and check your Zoo account before retrying.',
    } as const
    if (!projectId || !current()) return stale
    if (target !== undefined)
      return host({ type: 'restore', id, version, target })
    const [source, view] = await Promise.all([
      host({ type: 'source', version }),
      needsPlayerView(prompt, request.references?.length)
        ? getViewport?.()
            ?.captureView?.(projectId, version)
            .catch(() => undefined)
        : undefined,
    ])
    if (!source.ok) return source
    if (source.type !== 'source' || !current()) return stale
    try {
      const proposal = await agent.run(
        view
          ? {
              ...request,
              playerView: view.image,
              context: gameContext(view.scene),
            }
          : request,
        projectId,
        source.files,
        signal,
        (status) => report({ id, status }),
        {
          current,
          setSteer(steer) {
            if (pending.current === id) setZooSteer(() => steer)
          },
        }
      )
      if (!current()) return stale
      if (proposal instanceof Error)
        return { ok: false, error: proposal.message }
      const { changes, summary, say, command, cad } = proposal
      if (!Object.keys(changes).length)
        return { ok: true, type: 'world', say, command, cad }
      return host(
        { type: 'apply', id, version, changes, summary, say, stage },
        report
      )
    } catch {
      return {
        ok: false,
        error: 'Zookeeper could not finish this request. No edits were saved.',
      }
    }
  }
  async function design(
    prompt: string,
    world?: PlaygroundWorld,
    target?: number,
    references?: string[],
    profile?: KeeperProfile,
    turnId: string = crypto.randomUUID()
  ) {
    if (!revision || pending.current || writing.current || reloading) {
      return
    }
    const id = crypto.randomUUID()
    pending.current = id
    const active: ActiveEdit = { id, turnId, prompt, references, profile }
    if (target === undefined) {
      if (zoo) active.hosted = new AbortController()
      edit.current = active
      setCurrentPrompt(prompt)
      if (!activeChat.current) {
        activeChat.current = crypto.randomUUID()
        setChatId(activeChat.current)
      }
      savePrompt(active)
    }
    setBusy('turn')
    setMessage('')
    const startedAt = performance.now()
    setProgress({
      id,
      startedAt,
      status:
        target === undefined
          ? 'Reading your request…'
          : `Restoring v${target}…`,
    })
    const version = revision.version
    const viewport =
      target === undefined && window.electron?.playgroundCodex
        ? getViewport?.()
        : undefined
    const prepare = async ({
      token,
      script,
    }: NonNullable<AgentProgress['stage']>) => {
      if (!viewport || active.draft?.token === token) {
        return
      }
      discardDraft(active)
      const draft: Draft = { token, script, viewport, ready: false }
      active.draft = draft
      let sequence = 0
      function visibility(visible: boolean) {
        if (edit.current !== active || active.draft !== draft || draft.ready)
          return
        void host({
          type: 'stageVisibility',
          id,
          token,
          visible,
          sequence: sequence++,
        })
        setProgress((last) =>
          last?.id === id
            ? {
                ...last,
                status: visible
                  ? 'Testing game startup…'
                  : 'Draft ready. Waiting for Play to be visible…',
              }
            : last
        )
      }
      let error = ''
      try {
        error = await viewport.prepare(
          { ...revision, script, patch: undefined },
          visibility
        )
      } catch (reason) {
        error =
          (reason instanceof Error && reason.message) ||
          'Could not start the draft.'
      }
      // The host can cancel, steer or request another attempt under the same id.
      if (edit.current !== active || active.draft !== draft) {
        return
      }
      if (error) {
        discardDraft(active)
      } else {
        draft.ready = true
      }
      const reply = await host({ type: 'stageResult', id, token, error })
      if (
        edit.current === active &&
        active.draft === draft &&
        (!reply.ok || reply.type !== 'staged')
      ) {
        discardDraft(active)
      }
    }
    const report: ReportProgress = ({ stage, ...update }) => {
      if (pending.current === id && update.id === id && !active.cancelling) {
        setProgress((last) => ({
          ...update,
          startedAt,
          plan: update.plan ?? last?.plan,
        }))
        if (stage) void prepare(stage)
      }
    }
    let response: AgentResponse
    if (target !== undefined) {
      response = await host({ type: 'restore', id, version, target }, report)
    } else {
      const request: GamePrompt = {
        type: 'design',
        id,
        version,
        prompt,
        ...(profile && profile === readProfile?.()
          ? { sharedKeeper: profile.appearance.peek() }
          : {}),
        ...(viewport ? { stage: true } : {}),
        ...(references?.length ? { references } : {}),
        history: history.current,
        context: gameContext(world?.inspect()),
      }
      response =
        zoo && active.hosted
          ? await hostedDesign(
              zoo,
              revision.project?.id,
              request,
              active.hosted.signal,
              report
            )
          : await host(request, report)
    }
    if (active.steering) await active.steering
    if (pending.current !== id) {
      return
    }
    // Only the normal publication response may promote the prepared frame.
    if (
      !response.ok ||
      response.type !== 'world' ||
      response.cad ||
      !response.revision ||
      !active.draft?.ready ||
      active.draft.script !== response.revision.script ||
      revision.project?.id !== response.revision.project?.id
    ) {
      discardDraft(active)
    }
    edit.current = undefined
    setCurrentPrompt('')
    pending.current = undefined
    setBusy(undefined)
    setProgress(undefined)
    if (
      active.cancelling &&
      !(response.ok && response.type === 'world' && response.revision)
    )
      return
    prompt = active.prompt
    if (!response.ok) {
      if (target === undefined) {
        setQueue((items) => [
          { id: turnId, prompt, references, profile, error: response.error },
          ...items,
        ])
        return
      }
      return setMessage(response.error)
    }
    if (response.type === 'status') {
      updateAccount(response)
      return setMessage('Sign in to Codex to edit this world.')
    }
    if (response.type !== 'world') {
      return setMessage('Could not load the updated world.')
    }
    if (response.cad && bridge?.requestKcl) {
      setReview({ task: response.cad, prompt, turnId })
      return
    }
    if (response.cad) {
      return setMessage(
        'KCL work needs an open project in Zoo Design Studio. No request was sent to Zoo.'
      )
    }
    let result = ''
    if (response.revision) {
      publish(response.revision)
      result = 'Saved v' + String(response.revision.version)
      if (
        response.revision.summary &&
        !response.say?.startsWith(response.revision.summary)
      )
        result += ' · ' + response.revision.summary
    } else if (response.command?.startsWith('zk.hair')) {
      const patch = requestedHairChange(prompt, response.command)
      if (
        !patch ||
        !profile ||
        profile !== readProfile?.() ||
        world !== readWorld?.() ||
        bridge?.isCurrent?.() === false
      ) {
        return setMessage(
          'I couldn’t change my hair. Ask me again in a hub with Zookeeper.'
        )
      }
      return updateHair(prompt, profile, patch, turnId)
    } else if (response.command && world) {
      const command = response.command
      const text = await runCommand(() => world.execute(command))
      if (text === undefined) {
        return
      }
      result = text
    }
    const exchange = {
      prompt,
      reply: [response.say, result].filter(Boolean).join('\n').slice(0, 4000),
    }
    if (!response.revision) {
      setMessage(exchange.reply)
    }
    await record(exchange, true, turnId)
  }
  async function updateHair(
    prompt: string,
    profile: KeeperProfile,
    patch: KeeperAppearancePatch,
    turnId?: string
  ) {
    const reply = await runCommand(() => changeKeeperHair(profile, patch))
    if (reply === undefined || readProfile?.() !== profile) return
    setMessage(reply)
    await record({ prompt, reply }, true, turnId)
  }
  // Start only after React has applied the previous revision and the archive
  // append has finished. Read the current viewport, even after a full reload.
  useEffect(() => {
    const next = queue[0]
    if (
      !next ||
      next.error ||
      !revision ||
      busy ||
      review ||
      reloading ||
      chatBusy ||
      pending.current ||
      writing.current ||
      connection !== 'connected' ||
      (readWorld && runningVersion !== revision.version && !worldError)
    )
      return
    removeQueued(next.id)
    void design(
      next.prompt,
      readWorld?.(),
      undefined,
      next.references,
      next.profile,
      next.id
    )
  })
  async function submit(
    prompt: string,
    world: PlaygroundWorld | undefined,
    references?: string[]
  ) {
    const profile = readProfile?.()
    if (
      prompt &&
      studio &&
      connection === 'connected' &&
      (edit.current || queue.length)
    ) {
      const id = crypto.randomUUID()
      setQueue((items) => [...items, { id, prompt, references, profile }])
      return
    }
    if (!prompt || busy || writing.current || connection === 'checking') {
      return
    }
    setReview(undefined)
    setMessage('')
    if (profile && world && !references?.length) {
      const patch = directHairRequest(prompt)
      if (patch) {
        if (bridge?.isCurrent?.() === false)
          return setMessage('Return to the original hub to try again.')
        return updateHair(prompt, profile, patch)
      }
    }
    if (
      studio &&
      (connection === 'connected' ||
        /^(?:please )?(?:roll\s*back|revert|restore|go back)\b/i.test(prompt))
    ) {
      return design(prompt, world, undefined, references, profile)
    }
    if (!world) {
      return setMessage('Connect Codex to repair the saved game.')
    }
    if (connection !== 'connected') {
      if (/\bkcl\b/i.test(prompt)) {
        setMessage('Connect Codex in the Playground workspace to request KCL.')
      } else {
        const reply = await runCommand(() => world.execute(prompt))
        if (reply !== undefined) {
          await record({ prompt, reply }, false)
        }
      }
      return
    }

    const id = crypto.randomUUID()
    pending.current = id
    setBusy('turn')
    const scene = world.inspect()
    const before = JSON.stringify(scene)
    const reply = await host({
      type: 'turn',
      id,
      prompt,
      history: history.current,
      scene,
    })
    if (pending.current !== id) {
      return
    }
    pending.current = undefined
    setBusy(undefined)
    if (!reply.ok) {
      return setMessage(reply.error)
    }
    if (reply.type === 'status') {
      updateAccount(reply)
      return setMessage('Sign in with ChatGPT to continue with Codex.')
    }
    if (reply.type !== 'turn' || !isDecision(reply.decision)) {
      return setMessage('Codex returned an unsupported action.')
    }
    if (bridge?.isCurrent?.() === false) {
      return setMessage('Return to the original writable project to try again.')
    }
    const { say } = reply.decision
    const route = routeDecision(reply.decision)
    if (route.type === 'cad') {
      if (!bridge?.requestKcl) {
        return setMessage(
          'KCL work needs an open project in Zoo Design Studio. No request was sent to Zoo.'
        )
      }
      setReview({ task: route.task, prompt })
      return
    }
    if (route.type === 'local' && before !== JSON.stringify(world.inspect())) {
      return setMessage(
        'The scene changed while I was thinking. Ask again to use the new scene.'
      )
    }
    setMessage(say)
    const result =
      route.type === 'local'
        ? await runCommand(() => world.execute(route.command))
        : ''
    if (result === undefined) {
      return
    }
    const exchange = { prompt, reply: [say, result].filter(Boolean).join('\n') }
    await record(exchange)
  }
  async function approve() {
    const requestKcl = bridge?.requestKcl
    if (!review || !requestKcl || writing.current || (zoo && !zoo.current())) {
      return
    }
    setReview(undefined)
    try {
      const reply = await runCommand(() =>
        requestKcl(review.task, review.prompt)
      )
      if (reply === undefined) {
        return
      }
      setMessage(reply)
      await record({ prompt: review.prompt, reply }, false, review.turnId)
    } catch {
      setMessage('Check the project chat before retrying this request.')
    }
  }
  function local() {
    cancel()
    history.current = []
  }
  return {
    revision,
    fromDisk: world?.fromDisk,
    reloading,
    reload: () => {
      if (!studio || pending.current || writing.current || reloading) return
      setReloading(true)
      setReloadKey((key) => key + 1)
    },
    notice:
      notice && runningVersion === notice.version && !worldError
        ? `v${notice.version} · ${notice.summary}`
        : '',
    runningVersion,
    setRunningVersion,
    progress,
    queue,
    removeQueued,
    retryQueued,
    currentPrompt,
    steer,
    steering,
    canSteer:
      (!zoo || !!zooSteer) &&
      !!currentPrompt &&
      !!edit.current &&
      !edit.current.cancelling &&
      !steering,
    worldError,
    setWorldError,
    restore: (target: number) =>
      design(`Restore v${String(target)}`, undefined, target),
    log: visibleLog,
    chats,
    chatId,
    chatError,
    chatBusy,
    newChat,
    openChat,
    archiveChat,
    connection,
    hosted: zoo,
    codexConnection,
    problem,
    busy,
    message,
    review,
    cancel,
    submit,
    connect,
    local,
    approve,
  }
}
