import {
  instructionFiles,
  isInstructionFile,
  visiblePrompt,
} from '@src/lib/zookeeper/applicationContext'
import {
  getZookeeperEditPatchFromToolOutput,
  isSuccessfulKclEdit,
  normalizeZookeeperPatchPath,
} from '@src/lib/zookeeper/zookeeperEditPatch'
import {
  KCL_MIGRATION_PROMPT,
  type MigrationOriginal,
  forgetUnadmittedMigration,
  getMigrationOriginal,
  readMigrationOriginals,
  recordMigrationRestoreCandidate,
  saveMigrationOriginal,
} from '@src/lib/zookeeper/kclMigrationRestore'
import type {
  AttachmentRef,
  KclMigrationRequest,
  MlCopilotAccessDeniedCode,
  MlCopilotClientMessage,
  MlCopilotFile,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import { encode as msgpackEncode } from '@msgpack/msgpack'
import isEqual from 'react-fast-compare'
import {
  createReasoningModes,
  type MlCopilotModeId,
  type MlCopilotModeOption,
  parseMlCopilotModesResult,
  type ReasoningModes,
} from '@src/lib/zookeeper/reasoningModes'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { getKclVersion } from '@src/lib/kclVersion'
import { Socket, SocketConnectionError } from '@src/lib/socket'
import { v5 as uuid } from 'uuid'
import { cleanErrs, isErr } from '@src/lib/trap'
import { binaryToUuid, isArray, isRecord, uuidv4 } from '@src/lib/utils'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import {
  decodeReplayFrame,
  decodeZookeeperSocketMessage,
  makeReplayPageRequest,
  parseReplayResponse,
  type ReplayPage,
  type ReplayPageError,
} from '@src/lib/zookeeper/replayProtocol'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { S, transitions, xstateEventError } from '@src/machines/utils'
import ms from 'ms'
import type { ActorRefFrom } from 'xstate'
import {
  assertEvent,
  assign,
  cancel,
  createActor,
  enqueueActions,
  fromPromise,
  setup,
} from 'xstate'

// Uncomment and switch WebSocket below with this MockSocket for development.
// import { MockSocket } from '@src/mocks/copilot'

import type { ArtifactGraph } from '@src/lang/wasm'
import type { FileEntry, Project } from '@src/lib/project'
import type { FileMeta } from '@src/lib/types'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import {
  constructZookeeperUserPromptRequest,
  zookeeperProjectId,
  type PromptSelection,
} from '@src/lib/zookeeper/zookeeperPromptRequest'
import {
  encodeLegacyCurrentFiles,
  encodeLegacyProjectFiles,
} from '@src/lib/zookeeper/registry/legacy/currentFiles'

import toast from 'react-hot-toast'

export enum ZookeeperSetupErrors {
  ConversationNotFound = 'conversation not found',
  InvalidConversationId = 'Invalid conversation_id',
  NoRefParentSend = 'no ref parent send',
}

type TypeVariant<T, U = T> = U extends T ? keyof U : never
type MlCopilotAccessDeniedMessage = Extract<
  MlCopilotServerMessage,
  { access_denied: unknown }
>

// Keep the runtime guard exhaustive with the generated union. A new access
// denial code in @kittycad/lib must be handled here before TypeScript passes.
const ML_COPILOT_ACCESS_DENIED_CODES = {
  missing_payment_method: true,
  payment_method_failed: true,
  billing_threshold_reached: true,
  pay_as_you_go_disabled: true,
  upgrade_downgrade_abuse: true,
  admin: true,
} as const satisfies Record<MlCopilotAccessDeniedCode, true>

function isMlCopilotAccessDeniedCode(
  value: unknown
): value is MlCopilotAccessDeniedCode {
  return (
    typeof value === 'string' &&
    Object.hasOwn(ML_COPILOT_ACCESS_DENIED_CODES, value)
  )
}

function isMlCopilotAccessDeniedMessage(
  response: unknown
): response is MlCopilotAccessDeniedMessage {
  if (!isRecord(response) || !isRecord(response.access_denied)) return false

  const { access_denied: accessDenied } = response
  return (
    isMlCopilotAccessDeniedCode(accessDenied.code) &&
    typeof accessDenied.detail === 'string' &&
    typeof accessDenied.retryable === 'boolean'
  )
}

export {
  type MlCopilotModeId,
  type MlCopilotModeOption,
  parseMlCopilotModesResult,
}

type MlCopilotUserRequest = Omit<
  Extract<MlCopilotClientMessage, { type: 'user' }>,
  'mode'
> & {
  // The generated client still narrows this to the initially-known mode ids,
  // but mode discovery intentionally treats the backend-provided id as opaque.
  mode?: MlCopilotModeId
  project_id?: string
  active_file?: string
  correlation_id?: string
  engine_api_call_id?: string
}

export const createZookeeperCorrelation = (
  engineApiCallId: string | undefined,
  promptId: string = uuidv4()
) => ({
  correlation_id: promptId,
  ...(engineApiCallId ? { engine_api_call_id: engineApiCallId } : {}),
})

type MlCopilotProjectContextRequest = Extract<
  MlCopilotClientMessage,
  { type: 'project_context' }
> & {
  project_id?: string
  active_file?: string
  correlation_id?: string
  engine_api_call_id?: string
}

type MlCopilotClientMessageWithDiscoveredMode =
  | Exclude<MlCopilotClientMessage, { type: 'user' }>
  | MlCopilotUserRequest

type MlCopilotClientMessageUser<T = MlCopilotClientMessageWithDiscoveredMode> =
  T extends {
    type: 'user'
  }
    ? T
    : never

export function isMlCopilotUserRequest(
  x: unknown
): x is MlCopilotClientMessageUser {
  return isRecord(x) && x.type === 'user' && typeof x.content === 'string'
}

export enum ZookeeperManagerStates {
  Setup = 'setup',
  WaitForContinueCheck = 'wait-for-continue-check',
  ContinueCheck = 'continue-check',
  Ready = 'ready',
  Response = 'response',
  Request = 'request',
}

export enum ZookeeperManagerTransitions {
  AuthTokenChanged = 'auth-token-changed',
  MessageSend = 'message-send',
  UserReceive = 'user-receive',
  SocketFrame = 'socket-frame',
  ResponseReceive = 'response-receive',
  EditApplied = 'edit-applied',
  MigrationRestored = 'migration-restored',
  ModesReceive = 'modes-receive',
  ConversationClose = 'conversation-close',
  Cancel = 'cancel',
  Interrupt = 'interrupt',
  AbruptClose = 'abrupt-close',
  ResumeSuperseded = 'resume-superseded',
  NetworkOffline = 'network-offline',
  CacheSetupAndConnect = 'cache-setup-and-connect',
  BackendShutdown = 'backend-shutdown',
  SetupProgress = 'setup-progress',
  ReplayEditsDelivered = 'replay-edits-delivered',
  DiscardLateEdits = 'discard-late-edits',
  CheckLiveEdits = 'check-live-edits',
  AttachmentFetch = 'attachment-fetch',
  AttachmentByIdReceive = 'attachment-by-id-receive',
  ReplayPageFetch = 'replay-page-fetch',
  ReplayPageTimeout = 'replay-page-timeout',
  ReplayPageReceive = 'replay-page-receive',
  ReplayPageError = 'replay-page-error',
}

export const NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS = 3
export const ZOOKEEPER_SETUP_INACTIVITY_TIMEOUT_MS = 60_000
export const ZOOKEEPER_SETUP_ATTEMPT_TIMEOUT_MS = 120_000
export const ZOOKEEPER_HEARTBEAT_INTERVAL_MS = 4_000
export const ZOOKEEPER_HEARTBEAT_TIMEOUT_MS = 30_000
export const ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS = 30_000
export const ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE = 4409
const ZOOKEEPER_HEARTBEAT_TIMER_DRIFT_GRACE_MS = 5_000
// Matches text-to-cad's --ws-max-size.
export const ZOOKEEPER_MAX_MESSAGE_BYTES = 128 * 1024 * 1024

const ZOOKEEPER_REPLAY_SETUP_FAILURE_REASON =
  'Unable to load conversation history.'

const ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON =
  'Your project files are too large to send to Zookeeper. Try removing large STL/STEP files or splitting your project.'

class ProjectInputsChanged extends Error {}

class SocketClosedBeforeSend extends Error {}

class ZookeeperProjectTooLargeError extends Error {
  constructor() {
    super(ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON)
  }
}

class ZookeeperSetupConnectionError extends Error {
  closeReason?: string
  accessDeniedCode?: MlCopilotAccessDeniedCode
  retryable: boolean

  constructor(
    message: string,
    closeReason?: string,
    accessDeniedCode?: MlCopilotAccessDeniedCode,
    retryable = true
  ) {
    super(message)
    this.name = 'ZookeeperSetupConnectionError'
    this.closeReason = closeReason
    this.accessDeniedCode = accessDeniedCode
    this.retryable = retryable
  }
}

class ZookeeperReplayPaginationUnavailableError extends Error {}

function getSetupFailureReason(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined
  }
  if ('closeReason' in event && typeof event.closeReason === 'string') {
    return event.closeReason
  }
  if (
    'error' in event &&
    event.error instanceof ZookeeperSetupConnectionError
  ) {
    return event.error.closeReason
  }
  if (
    'error' in event &&
    event.error instanceof SocketConnectionError &&
    event.error.code === 1009
  ) {
    return ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON
  }
  return undefined
}

function getSetupAccessDeniedCode(
  event: unknown
): MlCopilotAccessDeniedCode | undefined {
  if (typeof event !== 'object' || event === null) {
    return undefined
  }
  if (
    'accessDeniedCode' in event &&
    isMlCopilotAccessDeniedCode(event.accessDeniedCode)
  ) {
    return event.accessDeniedCode
  }
  if (
    'error' in event &&
    event.error instanceof ZookeeperSetupConnectionError
  ) {
    return event.error.accessDeniedCode
  }
  return undefined
}

function isNonRetryableSetupFailure(event: unknown): boolean {
  return (
    typeof event === 'object' &&
    event !== null &&
    'error' in event &&
    event.error instanceof ZookeeperSetupConnectionError &&
    !event.error.retryable
  )
}

export type ZookeeperManagerEvents =
  | {
      type: ZookeeperManagerTransitions.AuthTokenChanged
      apiToken: string
    }
  | {
      type: 'xstate.done.state.(machine).ready'
      conversationId: undefined
    }
  | {
      type: 'xstate.error.actor.0.(machine).setup'
      conversationId: undefined
    }
  | {
      type: ZookeeperManagerTransitions.CacheSetupAndConnect
      refParentSend: (event: ZookeeperManagerEvents) => void
      interruptedRequestId?: string
      // If not present, a new conversation is created.
      conversationId?: string
    }
  | {
      type: ZookeeperManagerStates.Setup
      refParentSend: (event: ZookeeperManagerEvents) => void
      // If not present, a new conversation is created.
      conversationId?: string
    }
  | ({
      type: ZookeeperManagerTransitions.MessageSend
      promptId?: string
      originTabId?: string
      canSend?: () => boolean
      projectForPromptOutput: Project
      savedCloudRevision?: string
      prompt: string
      applicationProjectDirectory: string
      fileSelectedDuringPrompting: { entry: FileEntry; content: string }
      projectFiles: FileMeta[]
      mode?: MlCopilotModeId
      additionalFiles?: File[]
      migration?: Pick<KclMigrationRequest, 'request_id' | 'project_snapshot'>
      artifactGraph: ArtifactGraph
      engineApiCallId?: string
    } & PromptSelection)
  | {
      type: ZookeeperManagerStates.ContinueCheck
      canContinue?: () => boolean
      projectId?: string
      migrationProjectId?: string
      projectName: string
      projectFiles: FileMeta[]
      activeFile?: string
      engineApiCallId?: string
    }
  | {
      type: ZookeeperManagerTransitions.SocketFrame
      webSocket: WebSocket
      frame: LivePrompt | LiveResponse
    }
  | LivePrompt
  | LiveResponse
  | {
      type: ZookeeperManagerTransitions.EditApplied
      response: MlCopilotServerMessage
    }
  | {
      type: ZookeeperManagerTransitions.MigrationRestored
      requestId: string
    }
  | {
      type: ZookeeperManagerTransitions.ModesReceive
      defaultMode?: MlCopilotModeId
      modeOptions: MlCopilotModeOption[]
    }
  | {
      type: ZookeeperManagerTransitions.ConversationClose
    }
  | {
      type: ZookeeperManagerTransitions.Cancel
    }
  | {
      type: ZookeeperManagerTransitions.Interrupt
    }
  | {
      type: ZookeeperManagerTransitions.AbruptClose
      completedEdit?: CompletedEdit
      closeReason?: string
      accessDeniedCode?: MlCopilotAccessDeniedCode
    }
  | {
      type: ZookeeperManagerTransitions.ResumeSuperseded
      webSocket: WebSocket
    }
  | {
      type: ZookeeperManagerTransitions.NetworkOffline
    }
  | {
      type: ZookeeperManagerTransitions.BackendShutdown
    }
  | {
      type: ZookeeperManagerTransitions.SetupProgress
      edits?: LiveMessage[]
    }
  | {
      type: ZookeeperManagerTransitions.AttachmentFetch
      attachmentRef: AttachmentRef
    }
  | {
      type: ZookeeperManagerTransitions.AttachmentByIdReceive
      webSocket: WebSocket
      result: AttachmentByIdResult
    }
  | { type: ZookeeperManagerTransitions.ReplayEditsDelivered }
  | { type: ZookeeperManagerTransitions.DiscardLateEdits; batch: LiveMessage[] }
  | {
      type: ZookeeperManagerTransitions.CheckLiveEdits
      webSocket: WebSocket
      latest: Exchange
    }
  | { type: ZookeeperManagerTransitions.ReplayPageFetch }
  | { type: ZookeeperManagerTransitions.ReplayPageTimeout; requestId: string }
  | {
      type: ZookeeperManagerTransitions.ReplayPageReceive
      webSocket: WebSocket
      page: ReplayPage
    }
  | {
      type: ZookeeperManagerTransitions.ReplayPageError
      webSocket: WebSocket
      pageError: ReplayPageError
    }

export interface Exchange {
  migrationRequestId?: string
  /** A correlated live echo can identify a project omitted by replay. */
  liveProjectId?: string
  // Technically the WebSocket could send us a response at any time, without
  // ever having requested anything - such as on WebSocket 'open'.
  request?: MlCopilotClientMessageWithDiscoveredMode

  // A response may not necessarily ever come back! (Thus list remains empty.)
  // It's possible a request triggers multiple responses, such as reasoning,
  // deltas, tool_outputs.
  // The end of a response is signaled by 'end_of_stream'.
  // NOTE: THIS WILL *NOT* INCLUDE `delta` RESPONSES! SEE BELOW.
  responses: MlCopilotServerMessage[]
  /** A fresh prompt, edit or completion ends the overlap with replay. */
  liveProgress?: boolean

  // Local acknowledgements only; replayed edits must never be applied again.
  // Keep these references only until a later final answer allows cleanup.
  appliedEditResponses?: MlCopilotServerMessage[]
  /** Keep replay positions after releasing large applied tool outputs. */
  compactedEditPositions?: ReadonlyMap<number, string | undefined>
  compactedEditRuns?: ReadonlySet<string>
  /** A superseded creation may still be needed by a later full output. */
  compactedCreations?: ReadonlyMap<number, { run: string; paths: string[] }>

  // BELOW:
  // An optimization. `delta` messages will be appended here.
  deltasAggregated: string

  // Client-side start time for an in-progress response.
  startedAt?: Date
}

export type Conversation = {
  exchanges: Exchange[]
}

function compactAppliedEdits(
  exchange: Exchange,
  conversationId?: string
): Exchange {
  if (!exchange.appliedEditResponses?.length) {
    return exchange
  }

  const applied = new Set(exchange.appliedEditResponses)
  const finalAnswerIndex = exchange.responses.findLastIndex(
    (response) =>
      'end_of_stream' in response &&
      Boolean(response.end_of_stream.whole_response?.trim())
  )
  const compactedEditPositions = new Map(exchange.compactedEditPositions)
  const compactedEditRuns = new Set(exchange.compactedEditRuns)
  const compactedCreations = new Map(exchange.compactedCreations)
  // Later cumulative diffs still need the last acknowledged output of
  // their run. Release it once the pending write or its retry succeeds.
  const pendingByRun = new Map<string, number>()
  for (let index = 0; index < finalAnswerIndex; index++) {
    const response = exchange.responses[index]
    const run = editRunId(response)
    if (run && !applied.has(response)) pendingByRun.set(run, index)
  }
  const responses = exchange.responses.filter((response, index) => {
    if (index < finalAnswerIndex && applied.has(response)) {
      const run = editRunId(response)
      if (run && (pendingByRun.get(run) ?? -1) > index) return true
      applied.delete(response)
      if (run) compactedEditRuns.add(run)
      const position = editOrdinal(exchange, response)
      const id = editReceiptId(conversationId, exchange, response, position)
      compactedEditPositions.set(position, id)
      if (run && 'tool_output' in response) {
        const patch = getZookeeperEditPatchFromToolOutput(
          response.tool_output.result
        )
        const paths = patch?.changed_files
          ?.filter((file) => file.status === 'created')
          .map((file) => file.path)
        if (paths?.length) compactedCreations.set(position, { run, paths })
      }
      return false
    }
    return true
  })
  if (responses.length === exchange.responses.length) {
    return exchange
  }
  return {
    ...exchange,
    responses,
    compactedEditPositions,
    compactedEditRuns,
    compactedCreations,
    appliedEditResponses: applied.size ? Array.from(applied) : undefined,
  }
}

export type ZookeeperAttachmentFetchState =
  | { status: 'loading'; attachmentId?: string }
  | { status: 'loaded'; file: MlCopilotFile }
  | { status: 'error'; message: string }

export const getZookeeperAttachmentKey = (
  attachmentRef: Pick<AttachmentRef, 'prompt_id' | 'seq' | 'index'>
): string =>
  `${attachmentRef.prompt_id}:${attachmentRef.seq}:${attachmentRef.index}`

type AttachmentByIdResult =
  | Extract<
      MlCopilotServerMessage,
      { attachment_by_id: unknown }
    >['attachment_by_id']
  | Extract<
      MlCopilotServerMessage,
      { attachment_by_id_error: unknown }
    >['attachment_by_id_error']

function collectReplayAttachmentIds(value: unknown): Record<string, string> {
  const ids: Record<string, string> = {}
  if (!isRecord(value)) return ids

  for (const [id, reference] of Object.entries(value)) {
    if (!isRecord(reference)) continue
    const { prompt_id, seq, index } = reference
    if (
      (typeof prompt_id !== 'string' && !(prompt_id instanceof Uint8Array)) ||
      typeof seq !== 'number' ||
      !Number.isInteger(seq) ||
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0
    )
      continue
    const promptId = binaryToUuid(prompt_id)
    if (promptId) {
      ids[getZookeeperAttachmentKey({ prompt_id: promptId, seq, index })] = id
    }
  }
  return ids
}

type EditProgress = {
  has: (id: string) => boolean
  discarded?: (conversationId: string) => void
  resume?: (previous: object, files: Record<string, number[]>) => void
  /** Live edits buffered on the previous socket, before they had positions. */
  pending?: (
    requestId: string | undefined,
    edit: MlCopilotServerMessage
  ) => boolean
}

export interface ZookeeperManagerContext {
  // An unrecognized echo on an interrupted chat may be old. Retain it
  // without blocking Resume until live activity identifies a new turn.
  replyTo?: LivePrompt & { unconfirmedEdits?: LiveResponse[] }
  editReceipts?: EditProgress
  promptInputsChanged?: boolean
  migrationOriginals?: MigrationOriginal[]
  isSendingMigration?: boolean
  apiToken: string
  projectPath?: string
  clientCommands?: ClientCommandTransport
  reasoningModes?: ReasoningModes
  ws?: WebSocket
  abruptlyClosed: boolean
  setupFailed: boolean
  setupAttempt: number
  setupFailureReason?: string
  accessDeniedCode?: MlCopilotAccessDeniedCode
  closeReason?: string
  conversation?: Conversation
  conversationId?: string
  useLegacyReplay: boolean
  replayNextCursor?: string
  replayPageRequestId?: string
  replayPageError?: string
  // Live edits can arrive before an older page identifies their project.
  waitingForPrompt?: LiveMessage[]
  /** Replay omits the files sent with the local prompt. Keep one snapshot
   * across socket replacements for this conversation only. */
  submittedFiles?: {
    requestId: string
    projectId: string
    files: Record<string, number[]>
    /** Edits already in the transcript belong to an earlier submission. */
    earlier?: readonly { start: number; files: Record<string, number[]> }[]
  }
  setupEdits?: LiveMessage[]
  replayedEdits?: LiveMessage[]
  lastMessageId?: number
  cloudProjectSave?: boolean
  lastMessageType?: TypeVariant<MlCopilotServerMessage>
  canRetryResume?: boolean
  resumeBlocked?: boolean
  completionBeforeRecheck?: CompletedEdit
  fileFocusedOnInEditor?: FileEntry
  projectNameCurrentlyOpened?: string
  awaitingResponse: boolean
  attachmentsLoadedForCurrentPrompt: boolean
  attachmentFetches: Record<string, ZookeeperAttachmentFetchState>
  replayAttachmentIds: Record<string, string>
  pendingBackendShutdown: boolean
  defaultMode?: MlCopilotModeId
  modeOptions?: MlCopilotModeOption[]
  cachedSetup?: {
    refParentSend?: (event: ZookeeperManagerEvents) => void
    conversationId?: string
    interruptedRequestId?: string
    activeExchangeStartedAt?: Date
  }
}

export const zookeeperDefaultContext = (args: {
  input?: {
    editReceipts?: EditProgress
    apiToken?: string
    projectPath?: string
    clientCommands?: ClientCommandTransport
    reasoningModes?: ReasoningModes
  } | null
}): ZookeeperManagerContext => ({
  editReceipts: args.input?.editReceipts,
  apiToken: args.input?.apiToken ?? '',
  projectPath: args.input?.projectPath,
  clientCommands: args.input?.clientCommands,
  reasoningModes: args.input?.reasoningModes,
  ws: undefined,
  abruptlyClosed: false,
  setupFailed: false,
  setupAttempt: 0,
  setupFailureReason: undefined,
  accessDeniedCode: undefined,
  closeReason: undefined,
  conversation: undefined,
  useLegacyReplay: false,
  replayNextCursor: undefined,
  replayPageRequestId: undefined,
  replayPageError: undefined,
  cachedSetup: undefined,
  lastMessageId: undefined,
  lastMessageType: undefined,
  fileFocusedOnInEditor: undefined,
  projectNameCurrentlyOpened: undefined,
  awaitingResponse: false,
  attachmentsLoadedForCurrentPrompt: true,
  attachmentFetches: {},
  replayAttachmentIds: {},
  pendingBackendShutdown: false,
  defaultMode: undefined,
  modeOptions: undefined,
})

const ZOOKEEPER_DISCONNECT_LOG_PREFIX = '[zookeeper-disconnect]'

function logZookeeperDisconnect(message: string, metadata?: unknown) {
  console.warn(ZOOKEEPER_DISCONNECT_LOG_PREFIX, message, metadata)
}

type ZookeeperErrorContext = Pick<
  ZookeeperManagerContext,
  | 'conversationId'
  | 'awaitingResponse'
  | 'pendingBackendShutdown'
  | 'lastMessageId'
  | 'lastMessageType'
> & {
  exchangeCount: Conversation['exchanges']['length'] | undefined
  readyState: ReturnType<typeof getWebSocketReadyStateLabel>
}

function zookeeperErrorContext(
  context: ZookeeperManagerContext
): ZookeeperErrorContext {
  return {
    conversationId: context.conversationId,
    awaitingResponse: context.awaitingResponse,
    pendingBackendShutdown: context.pendingBackendShutdown,
    lastMessageId: context.lastMessageId,
    lastMessageType: context.lastMessageType,
    exchangeCount: context.conversation?.exchanges.length,
    readyState: getWebSocketReadyStateLabel(context.ws?.readyState),
  }
}

function terminalSetupFailureMessage(
  context: ZookeeperManagerContext,
  event: unknown
): string {
  return (
    getSetupFailureReason(event) ??
    context.setupFailureReason ??
    (context.conversationId === undefined
      ? `Zookeeper couldn't connect after ${NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS} attempts.`
      : `Zookeeper couldn't load this conversation after ${NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS} attempts.`)
  )
}

function reportZookeeperClientError(args: {
  code: ClientErrorCode
  error: Error
  dedupeKey?: string
  extra?: Record<string, unknown>
}) {
  // Transient backend and websocket lifecycle events are not reported
  // individually. Setup failures are reported once only after retries are
  // exhausted and the recovery UI becomes visible.
  void reportClientError({
    code: args.code,
    message: args.error.message,
    error: args.error,
    dedupeKey: args.dedupeKey,
    extra: {
      source: 'ZookeeperManagerMachine',
      ...args.extra,
    },
  })
}

function getWebSocketReadyStateLabel(
  readyState: number | undefined
): string | undefined {
  switch (readyState) {
    case WebSocket.CONNECTING:
      return 'CONNECTING'
    case WebSocket.OPEN:
      return 'OPEN'
    case WebSocket.CLOSING:
      return 'CLOSING'
    case WebSocket.CLOSED:
      return 'CLOSED'
    case undefined:
    default:
      return undefined
  }
}

function isString(x: unknown): x is string {
  return typeof x === 'string'
}

function isPresent<T>(x: undefined | T): x is T {
  return x !== null && x !== undefined
}

const intentionalZookeeperCloses = new WeakSet<WebSocket>()

function closeZookeeperWebSocket(ws: WebSocket | undefined) {
  if (ws?.readyState !== WebSocket.OPEN) return
  intentionalZookeeperCloses.add(ws)
  ws.close()
}

type BackendShutdownMessage = Extract<
  MlCopilotServerMessage,
  { backend_shutdown: { reason?: string } }
>

function isBackendShutdownMessage(
  response: unknown
): response is BackendShutdownMessage {
  if (typeof response !== 'object' || response === null) return false
  const candidate = response as { backend_shutdown?: { reason?: string } }
  return typeof candidate.backend_shutdown === 'object'
}

export function isResponseComplete(response: MlCopilotServerMessage): boolean {
  return 'end_of_stream' in response || 'error' in response
}

function getMigrationRequestIdForError(
  context: ZookeeperManagerContext,
  response: MlCopilotServerMessage
): string | undefined {
  if (!('error' in response) || !context.awaitingResponse) return

  const exchange = context.conversation?.exchanges.at(-1)
  const requestId = exchange?.migrationRequestId
  if (requestId) {
    return context.migrationOriginals?.find(
      (item) => item.requestId === requestId
    )?.requestId
  }
  if (context.projectPath) {
    return getMigrationOriginal(
      context.projectPath,
      exchange,
      context.migrationOriginals
    )?.requestId
  }
}

function isAttachmentsLoadedMessage(
  response: unknown
): response is { attachments_loaded: object } {
  return (
    typeof response === 'object' &&
    response !== null &&
    'attachments_loaded' in response
  )
}

const ZOOKEEPER_ATTACHMENT_READ_ERROR_MESSAGE =
  "We couldn't read the attachment. It may have been moved, deleted, or become unavailable. Reattach it and try again."

class ZookeeperAttachmentReadError extends Error {
  constructor(cause: unknown) {
    super(ZOOKEEPER_ATTACHMENT_READ_ERROR_MESSAGE, { cause })
    this.name = 'ZookeeperAttachmentReadError'
  }
}

export async function toMlCopilotFile(
  file: File
): Promise<MlCopilotFile | Error> {
  let data: ArrayBuffer
  try {
    data = await file.arrayBuffer()
  } catch (error) {
    if (isErr(error) && error.name === 'NotFoundError') {
      return new ZookeeperAttachmentReadError(error)
    }
    return isErr(error)
      ? error
      : new Error('Unknown attachment read error', { cause: error })
  }

  return {
    name: file.name,
    mimetype: file.type || 'application/octet-stream',
    data: globalThis.window?.electron
      ? Object.values(new Uint8Array(data))
      : Array.from(new Uint8Array(data)),
  }
}

export const ZookeeperConversationToMarkdown = (
  conversation?: Conversation
): string => {
  if (conversation === undefined) return ''

  let agg = ''
  let meta = ''

  for (const exchange of conversation.exchanges) {
    let entry = ''
    let reason = ''
    if (exchange.request) {
      if ('content' in exchange.request) {
        entry += '## You:\n\n'
        entry += exchange.request.content + '\n\n'
      }
    }
    for (const response of exchange.responses) {
      const activity = parseZookeeperActivity(response)
      let content: string | undefined
      if (activity) {
        content =
          activity.kind === 'tool'
            ? activity.label || activity.name.replaceAll('_', ' ')
            : activity.text
      } else if ('reasoning' in response) {
        if ('content' in response.reasoning) {
          if (
            [
              'created_kcl_file',
              'updated_kcl_file',
              'deleted_kcl_file',
              'created_project_file',
              'updated_project_file',
              'deleted_project_file',
            ].includes(response.reasoning.type) === false
          ) {
            content = response.reasoning.content
          }
        } else if ('error' in response.reasoning) {
          reason += `**${response.reasoning.error}**\n\n`

          // We will ignore code. It adds a lot of noise. We can look at honeycomb
          // with the api call id if we really want it.
        } else if ('code' in response.reasoning) {
          reason += '~~Code redacted~~\n\n'
        } else if ('steps' in response.reasoning) {
          for (const step of response.reasoning.steps) {
            reason += `* ${step.filepath_to_edit}: ${step.edit_instructions}\n\n`
          }
        }
      }
      if (content !== undefined) {
        reason += `${content.replace(/```[\s\S]*?```/gm, '~~Code redacted~~')}\n\n`
      }
      if ('error' in response) {
        reason += `**${response.error.detail}**\n\n`
      }

      // An error signals end of stream as well.
      if ('error' in response || 'end_of_stream' in response) {
        let time = 0
        if ('end_of_stream' in response) {
          time =
            new Date(response.end_of_stream.completed_at ?? 0).getTime() -
            new Date(response.end_of_stream.started_at ?? 0).getTime()
        }

        entry += `## Zookeeper (${time === 0 ? 'unknown' : ms(time, { long: true })}):\n\n`
        entry += reason + '\n'
        entry += new Array(80).fill('-').join('') + '\n\n'

        if ('end_of_stream' in response) {
          entry += response.end_of_stream.whole_response ?? '' + '\n'
          meta = `#### Conversation Id: ${response.end_of_stream.conversation_id}\n`
        }
      }
    }
    agg += entry + '\n\n'
  }

  return meta + '\n' + agg + '\n\n'
}

function xor(a: boolean, b: boolean): boolean {
  return (a && !b) || (!a && b)
}

function isMlCopilotServerMessage(
  response: unknown
): response is MlCopilotServerMessage {
  if (
    typeof response === 'object' &&
    response !== null &&
    'body' in response &&
    typeof response.body === 'object' &&
    response.body !== null &&
    xor(
      'error' in response.body,
      xor(
        'info' in response.body,
        xor(
          'conversation_id' in response.body,
          xor(
            'delta' in response.body,
            xor(
              'tool_output' in response.body,
              xor(
                'reasoning' in response.body,
                'end_of_stream' in response.body
              )
            )
          )
        )
      )
    )
  ) {
    return false
  }
  return true
}

function isCurrentReplayRequest(
  context: ZookeeperManagerContext,
  webSocket: WebSocket,
  requestId: string | undefined
): boolean {
  return (
    context.ws === webSocket &&
    Boolean(context.replayPageRequestId) &&
    context.replayPageRequestId === requestId
  )
}

function visibleRequest(request: MlCopilotUserRequest): MlCopilotUserRequest {
  const files = request.additional_files
  if (isArray(files) && files.some(isInstructionFile)) {
    return {
      ...request,
      additional_files: files.filter((file) => !isInstructionFile(file)),
    }
  }
  return { ...request, content: visiblePrompt(request.content) }
}

// A live edit can extend this same exchange before the writer sees it.
// Only the replayed portion can supersede an edit without a local receipt.
const historyEdits = new WeakSet<MlCopilotServerMessage>()

export function appendReplayMessages(
  exchanges: Exchange[],
  messages: readonly unknown[]
): void {
  for (const byteMessage of messages) {
    const responseReplay = decodeReplayFrame(byteMessage)
    if (!isRecord(responseReplay) || !isMlCopilotServerMessage(responseReplay))
      continue
    Object.freeze(responseReplay)

    // Don't show deltas because they are aggregated in the end_of_stream
    if ('delta' in responseReplay) continue

    if ('type' in responseReplay && responseReplay.type === 'user') {
      if (isMlCopilotUserRequest(responseReplay)) {
        exchanges.push({
          request: visibleRequest(responseReplay),
          responses: [],
          deltasAggregated: '',
        })
      }
      continue
    }

    // Find the last exchange or create an empty one and add it
    let lastExchange = exchanges.at(-1)
    if (lastExchange === undefined) {
      lastExchange = {
        responses: [],
        deltasAggregated: '',
      }
      exchanges.push(lastExchange)
    }

    // The UI reads answer text from deltasAggregated. Replay skips
    // individual deltas, so restore that field from the full answer.
    if ('end_of_stream' in responseReplay) {
      lastExchange.deltasAggregated =
        responseReplay.end_of_stream.whole_response ?? ''
    }

    if (isEdit(responseReplay)) historyEdits.add(responseReplay)
    lastExchange.responses.push(responseReplay)
  }
}

export function prependReplayMessages(
  exchanges: Exchange[],
  messages: readonly unknown[]
): Exchange[] {
  const older: Exchange[] = []
  appendReplayMessages(older, messages)
  // A peer prompt shown immediately may turn out to be an older echo.
  // Keep the original position and its authoritative edit history.
  exchanges = exchanges.filter(
    (exchange) =>
      !exchange.liveProgress ||
      !isMlCopilotUserRequest(exchange.request) ||
      !alreadyReceived(older, exchange.request)
  )
  const first = exchanges[0]
  const last = older.at(-1)
  if (!first || first.request || !last) return [...older, ...exchanges]

  older[older.length - 1] = {
    ...last,
    ...first,
    request: last.request,
    responses: [...last.responses, ...first.responses],
    deltasAggregated:
      first.responses.some((response) => 'end_of_stream' in response) ||
      first.deltasAggregated
        ? first.deltasAggregated
        : last.deltasAggregated,
  }
  return [...older, ...exchanges.slice(1)]
}

function alreadyReceived(exchanges: Exchange[], request: MlCopilotUserRequest) {
  return (
    !!request.correlation_id &&
    exchanges.some(
      (exchange) =>
        isMlCopilotUserRequest(exchange.request) &&
        exchange.request.correlation_id === request.correlation_id
    )
  )
}

// A reconnect can replay only the previous completed turn. If all pages
// agree that our interrupted prompt isn't there yet, keep its live echo
// as the current turn without sending the prompt a second time.
function reconcileInterruptedEcho(
  frame: LivePrompt,
  exchanges: Exchange[],
  morePages: boolean
): LivePrompt {
  if (
    frame.interruptedEcho &&
    !morePages &&
    (!exchanges.length ||
      exchanges.at(-1)?.responses.some(isResponseComplete)) &&
    !alreadyReceived(exchanges, frame.request)
  )
    return { ...frame, interruptedEcho: false }
  return frame
}

function appendReceivedUser(
  exchanges: Exchange[],
  request: MlCopilotUserRequest
): Exchange[] {
  if (alreadyReceived(exchanges, request)) return exchanges
  return [
    ...exchanges,
    {
      request: visibleRequest(request),
      liveProgress: true,
      responses: [],
      deltasAggregated: '',
      startedAt: new Date(),
    },
  ]
}

export const hasBeenInterruptedOnLast = (exchanges: Exchange[]) => {
  const lastExchange = exchanges.at(-1)
  if (lastExchange === undefined) {
    return false
  }

  const lastResponse = lastExchange.responses.at(-1)
  return (
    lastResponse === undefined ||
    !isResponseComplete(lastResponse) ||
    ('error' in lastResponse && lastExchange.migrationRequestId !== undefined)
  )
}

type XSInput<T> = {
  input: { event: Extract<ZookeeperManagerEvents, { type: T }> } & {
    context: ZookeeperManagerContext
  }
  signal: AbortSignal
}

type LivePrompt = {
  type: ZookeeperManagerTransitions.UserReceive
  request: MlCopilotUserRequest
  interruptedEcho?: boolean
  /** An earlier user echo alone cannot take over a running reply. */
  earlierEcho?: boolean
  /** Replay must distinguish an older echo from a peer interrupting a send. */
  duringEncoding?: boolean
}

type LiveResponse = {
  type: ZookeeperManagerTransitions.ResponseReceive
  response: MlCopilotServerMessage
}

type LiveMessage = LivePrompt | LiveResponse

type CompletedEdit = {
  promptId?: string
  runId?: string
  response: MlCopilotServerMessage
}

// A replay page can identify a duplicate before its prompt is loaded.
// Text alone isn't unique. Two replies can legitimately say the same thing.
function earlierCompletion(
  exchanges: Exchange[],
  response: MlCopilotServerMessage
) {
  if (!('end_of_stream' in response)) return false
  const { id } = response.end_of_stream
  return (
    !!id &&
    exchanges.some(
      (exchange, index) =>
        index < exchanges.length - 1 &&
        exchange.responses.some(
          (item) =>
            'end_of_stream' in item && isEqual(item.end_of_stream.id, id)
        )
    )
  )
}

// Verification deliberately reopens the socket after the terminal frame.
// The saved transcript can lag that frame, or start midway through the
// answer. Wait for its prompt before restoring the observed completion.
function restoreRecheckedCompletion(
  exchanges: Exchange[],
  done: CompletedEdit | undefined,
  morePages: boolean
) {
  const last = exchanges.at(-1)
  if (
    !done?.runId ||
    last?.responses.some(isResponseComplete) ||
    earlierCompletion(exchanges, done.response)
  )
    return
  if (!last?.request) return morePages ? done : undefined
  if (
    !isMlCopilotUserRequest(last.request) ||
    (done.promptId && last.request.correlation_id !== done.promptId) ||
    !hasEditRun(last, done.runId)
  )
    return
  const { response } = done
  exchanges[exchanges.length - 1] = {
    ...last,
    responses: [...last.responses, response],
    deltasAggregated:
      ('end_of_stream' in response && response.end_of_stream.whole_response) ||
      last.deltasAggregated,
  }
}

type ZookeeperConnectionSetupResult = Partial<ZookeeperManagerContext> & {
  liveMessages?: LiveMessage[]
}

function isEdit(response: MlCopilotServerMessage) {
  return (
    'tool_output' in response &&
    isSuccessfulKclEdit(response.tool_output.result)
  )
}

export function editRunId(response: MlCopilotServerMessage) {
  if ('tool_output' in response && isEdit(response))
    return getZookeeperEditPatchFromToolOutput(response.tool_output.result)
      ?.run_id
}

export function editOrdinal(
  exchange: Exchange,
  response: MlCopilotServerMessage
) {
  let ordinal = 0
  for (const candidate of exchange.responses) {
    if (!isEdit(candidate)) continue
    // A later file can finish before an earlier one. Skip only the exact
    // positions that were removed, regardless of acknowledgement order.
    while (exchange.compactedEditPositions?.has(ordinal)) ordinal++
    if (candidate === response) break
    ordinal++
  }
  return ordinal
}

// Continue sends a fresh project snapshot. An edit that was already in
// history can still be redelivered, but it can't use the new snapshot
// to overwrite an intervening save. Keep only the affected file bytes.
function earlierSubmissions(
  exchange: Exchange,
  previous: ZookeeperManagerContext['submittedFiles']
) {
  const earlier = [...(previous?.earlier ?? [])]
  const start = earlier.length
  let ordinal = 0
  for (const response of exchange.responses) {
    if (!('tool_output' in response) || !isEdit(response)) continue
    while (exchange.compactedEditPositions?.has(ordinal)) ordinal++
    if (ordinal++ < start) continue
    const files: Record<string, number[]> = {}
    const patch = getZookeeperEditPatchFromToolOutput(
      response.tool_output.result
    )
    for (const file of patch?.changed_files ?? []) {
      const path = normalizeZookeeperPatchPath(file.path)
      const bytes = previous?.files[path]
      if (bytes) files[path] = bytes
    }
    earlier[ordinal - 1] = { start, files }
  }
  return earlier
}

function isAttachmentResponse(response: MlCopilotServerMessage) {
  return 'attachments' in response || 'attachments_error' in response
}

function isReplyProgress(response: MlCopilotServerMessage) {
  return (
    'delta' in response || 'activity' in response || 'reasoning' in response
  )
}

function samePrompt(previous: LivePrompt, request: MlCopilotUserRequest) {
  return (
    !!request.correlation_id &&
    previous.request.correlation_id === request.correlation_id &&
    previous.request.project_id === request.project_id
  )
}

// An echo of an open prompt must not split it from edits already waiting
// for verification. A duplicate after completion must not reopen the turn.
function repeatedFrame(
  messages: LiveMessage[],
  response: MlCopilotServerMessage | MlCopilotUserRequest,
  activePromptId?: string
) {
  const prompt = isMlCopilotUserRequest(response)
  if (!prompt && !isEdit(response)) return false
  const end = messages.findLastIndex(
    (frame) => 'response' in frame && isResponseComplete(frame.response)
  )
  // An echoed prompt after its answer isn't the start of another turn.
  // Keep the completion visible even if the first echo was omitted.
  if (prompt) {
    const latest = messages.findLast((frame) => 'request' in frame)
    if (latest && samePrompt(latest, response)) return true
    return (
      end >= 0 &&
      !!response.correlation_id &&
      (messages.some(
        (frame, i) =>
          i < end &&
          'request' in frame &&
          frame.request.correlation_id === response.correlation_id
      ) ||
        (activePromptId === response.correlation_id &&
          !messages.some((frame) => 'request' in frame)))
    )
  }
  return (
    end > 0 &&
    messages.some(
      (frame, i) =>
        i < end && 'response' in frame && isEqual(frame.response, response)
    )
  )
}

// Replay can lag the socket by several edits. A position alone can
// therefore identify a completely different write after reconnecting.
// Keep a compact description of the changed files, not their contents.
const editKeys = new WeakMap<MlCopilotServerMessage, string>()
function editKey(response: MlCopilotServerMessage) {
  const cached = editKeys.get(response)
  if (cached) return cached
  if (!('tool_output' in response)) return
  const { result } = response.tool_output
  if (!isSuccessfulKclEdit(result)) return
  const patch = getZookeeperEditPatchFromToolOutput(result)
  const outputs = new Map(
    Object.entries(result.outputs ?? {}).map(([name, contents]) => [
      normalizeZookeeperPatchPath(name),
      contents,
    ])
  )
  const describe = (code?: string) =>
    code == null ? undefined : uuid(new TextEncoder().encode(code), uuid.URL)
  const files = patch?.changed_files
    ?.map((file) => {
      const path = normalizeZookeeperPatchPath(file.path)
      return JSON.stringify([
        path,
        file.status,
        describe(outputs.get(path)),
        describe(
          file.status === 'deleted'
            ? file.previous_contents
            : file.status === 'modified'
              ? file.diff
              : file.contents
        ),
      ])
    })
    .sort()
  const key = JSON.stringify([patch?.run_id, files])
  editKeys.set(response, key)
  return key
}

export function editReceiptId(
  conversationId: string | undefined,
  exchange: Exchange,
  response: MlCopilotServerMessage,
  position?: number
) {
  if (!conversationId || !('tool_output' in response) || !isEdit(response))
    return
  const runId = editRunId(response)
  // migrate_kcl's local correlation ID and request ID aren't on replay.
  // The patch run ID survives even when the restore candidate has changed.
  const promptId =
    !exchange.migrationRequestId && isMlCopilotUserRequest(exchange.request)
      ? exchange.request.correlation_id
      : undefined
  if (!promptId && !runId) return
  const key = editKey(response)
  const prefix = JSON.stringify([conversationId, promptId, key]) + ':'
  // Only repeats of this exact change need an occurrence number. An
  // intentional A, B, A still has two distinct writes of A.
  let occurrence = 0
  for (const previous of exchange.responses) {
    if (previous === response) break
    if (editKey(previous) === key) occurrence++
  }
  if (exchange.compactedEditPositions?.size) {
    const ordinal = position ?? editOrdinal(exchange, response)
    for (const [index, id] of exchange.compactedEditPositions)
      if (index < ordinal && id?.startsWith(prefix)) occurrence++
  }
  return prefix + occurrence
}

export type LaterEdit =
  | string
  | {
      id?: string
      response: Extract<MlCopilotServerMessage, { tool_output: unknown }>
      exchangeId: number
      received: boolean
    }

// migrate_kcl replays as an uncorrelated user prompt. In that format
// project_name holds the original namespaced project ID, not a label.
export function zookeeperProjectMatch(
  exchange: Pick<Exchange, 'request' | 'liveProjectId'> | undefined,
  projectId: string,
  projectName: string,
  migrationProjectId = projectId
) {
  const { request, liveProjectId } = exchange ?? {}
  if (liveProjectId && liveProjectId !== projectId) return 'mismatch'
  if (!isMlCopilotUserRequest(request)) return 'unknown'
  if (request.project_id !== undefined)
    return request.project_id === projectId ? 'confirmed' : 'mismatch'
  if (!request.correlation_id && request.content === KCL_MIGRATION_PROMPT)
    return request.project_name === migrationProjectId
      ? 'confirmed'
      : 'mismatch'
  // Ordinary project names are not unique, but a conflicting name on
  // an ID-less replay rules out using this project's files.
  if (request.project_name && request.project_name !== projectName)
    return 'mismatch'
  return liveProjectId ? 'confirmed' : 'unknown'
}

export function retainedSubmission(
  { submittedFiles }: ZookeeperManagerContext,
  requestId: string | undefined,
  projectId: string | undefined
) {
  return requestId &&
    submittedFiles?.requestId === requestId &&
    submittedFiles.projectId === projectId
    ? submittedFiles
    : undefined
}

/** Original transcript order survives redelivery, paging and compaction. */
export function* laterEdits(
  context: ZookeeperManagerContext,
  index: number,
  response: MlCopilotServerMessage,
  projectId: string,
  projectName: string,
  migrationProjectId?: string
) {
  const exchanges = context.conversation?.exchanges ?? []
  for (let i = index; i < exchanges.length; i++) {
    const exchange = exchanges[i]
    const request = exchange.request
    if (
      zookeeperProjectMatch(
        exchange,
        projectId,
        projectName,
        migrationProjectId
      ) === 'mismatch'
    )
      continue
    const current = i === index
    const position = current ? editOrdinal(exchange, response) : -1
    for (const [ordinal, id] of exchange.compactedEditPositions ?? []) {
      if (id && ordinal > position && context.editReceipts?.has(id)) yield id
    }
    const start = current ? exchange.responses.indexOf(response) + 1 : 0
    let ordinal = position + 1
    for (let j = start; j < exchange.responses.length; j++) {
      const later = exchange.responses[j]
      if (!isEdit(later)) continue
      while (exchange.compactedEditPositions?.has(ordinal)) ordinal++
      const id = editReceiptId(
        context.conversationId,
        exchange,
        later,
        ordinal++
      )
      const received = !!id && !!context.editReceipts?.has(id)
      // On a fresh opening there's no local receipt. History establishes
      // which paths became stale, but never authorizes another write.
      // Keep the original order of live edits still awaiting verification.
      const requestId = isMlCopilotUserRequest(request)
        ? request.correlation_id
        : undefined
      if (
        'tool_output' in later &&
        (received ||
          (historyEdits.has(later) &&
            !context.editReceipts?.pending?.(requestId, later)))
      )
        yield { id, response: later, exchangeId: i, received }
    }
  }
}

// The server may omit a prompt echo, including between two replies.
// Preserve the same boundaries if we disconnect before history arrives.
export function* liveTurns(messages: LiveMessage[]) {
  for (let start = 0; start < messages.length; ) {
    const first = messages[start]
    const user = 'request' in first ? first : undefined
    const responses: LiveResponse[] = []
    const edits: MlCopilotServerMessage[] = []
    let end = user ? start + 1 : start
    let closed = false
    while (end < messages.length) {
      const frame = messages[end]
      if ('request' in frame) break
      responses.push(frame)
      if (isEdit(frame.response)) edits.push(frame.response)
      end++
      if (isResponseComplete(frame.response)) {
        closed = true
        break
      }
    }
    yield { user, responses, edits, closed, end }
    start = end
  }
}

function hasEditRun(exchange: Exchange, run: string) {
  return (
    exchange.compactedEditRuns?.has(run) ||
    exchange.responses.some((item) => editRunId(item) === run)
  )
}

function finishedRun(exchanges: Exchange[], run: string) {
  // An exchange without a prompt can hold unrelated response streams.
  // Only a final answer *after* an edit closes that prompt's run.
  return exchanges.findLast((exchange) => {
    if (!exchange.liveProgress || !isMlCopilotUserRequest(exchange.request))
      return false
    if (exchange.compactedEditRuns?.has(run)) return true
    const end = exchange.responses.findLastIndex(
      (item) => 'end_of_stream' in item
    )
    return (
      end > 0 &&
      exchange.responses.some((item, i) => i < end && editRunId(item) === run)
    )
  })
}

// Prompt echoes are optional. A single batch can interleave the current
// answer with redelivered edits or completions from a different project.
function earlierReply(
  exchanges: Exchange[],
  response: MlCopilotServerMessage,
  hint?: LivePrompt
): LivePrompt | undefined {
  const run = editRunId(response)
  const completion =
    'end_of_stream' in response ? response.end_of_stream : undefined
  if (!run && !completion) return
  const owner = exchanges.findLast((exchange) => {
    if (run) return hasEditRun(exchange, run)
    if (!completion) return false
    const hinted =
      hint?.request.correlation_id &&
      isMlCopilotUserRequest(exchange.request) &&
      hint.request.correlation_id === exchange.request.correlation_id
    return exchange.responses.some(
      (item) =>
        'end_of_stream' in item &&
        (completion.id
          ? isEqual(item.end_of_stream.id, completion.id)
          : hinted && isEqual(item.end_of_stream, completion))
    )
  })
  if (
    !owner ||
    owner === exchanges.at(-1) ||
    !isMlCopilotUserRequest(owner.request)
  )
    return
  return {
    type: ZookeeperManagerTransitions.UserReceive,
    request:
      hint?.request.correlation_id &&
      hint.request.correlation_id === owner.request.correlation_id
        ? hint.request
        : owner.request,
    earlierEcho: true,
  }
}

// A setup batch can span several prompts already present in replay.
// Only the active prompt can still receive live replies. Forward matching
// edits to the writer with their original prompt, without replaying older
// completions against the active one.
function joinLiveEdits(
  exchanges: Exchange[],
  messages: LiveMessage[],
  morePages: boolean,
  { conversationId, editReceipts, awaitingResponse }: ZookeeperManagerContext
) {
  const liveMessages: LiveMessage[] = []
  const replayedEdits: LiveMessage[] = []
  let replyTo: LivePrompt | undefined
  const prompts = new Map<string, number>()
  for (const [index, { request }] of exchanges.entries()) {
    if (isMlCopilotUserRequest(request) && request.correlation_id)
      prompts.set(request.correlation_id, index)
  }
  const latest = exchanges.at(-1)
  // Replay can identify a delayed echo of the active or an older prompt.
  // Neither starts another turn after a live edit. Keep the edit and its
  // completion together, including while we wait for another page.
  if (
    awaitingResponse &&
    isMlCopilotUserRequest(latest?.request) &&
    !latest.responses.some(isResponseComplete)
  ) {
    const active = latest.request
    const firstEdit = messages.findIndex(
      (frame) => 'response' in frame && isEdit(frame.response)
    )
    if (firstEdit >= 0)
      messages = messages.filter((frame, index) => {
        if (index <= firstEdit || !('request' in frame)) return true
        const { correlation_id: id, project_id: project } = frame.request
        if (!id || !prompts.has(id)) return true
        return (
          id === active.correlation_id &&
          !!project &&
          !!active.project_id &&
          project !== active.project_id
        )
      })
  }
  // Several whole turns may precede the first prompt on this replay page.
  // No response before a known prompt can belong to that prompt.
  const lastAnchor = messages.findLastIndex(
    (frame) =>
      'request' in frame &&
      !!frame.request.correlation_id &&
      prompts.has(frame.request.correlation_id)
  )
  for (const turn of liveTurns(messages)) {
    const { closed, end } = turn
    let { user } = turn
    let hint = user
    const responses: LiveResponse[] = []
    const edits: MlCopilotServerMessage[] = []
    for (const frame of turn.responses) {
      const earlier = earlierReply(exchanges, frame.response, hint)
      if (earlier) {
        hint = earlier
        if (isEdit(frame.response)) replayedEdits.push(earlier, frame)
        continue
      }
      if (isReplyProgress(frame.response) || isEdit(frame.response))
        hint = undefined
      responses.push(frame)
      if (isEdit(frame.response)) edits.push(frame.response)
    }
    // A previous prompt's echo doesn't claim the next distinct answer.
    // Keep the hint across setup only to recognize its own redelivery.
    if (
      user?.request.correlation_id &&
      isMlCopilotUserRequest(latest?.request) &&
      user.request.correlation_id !== latest.request.correlation_id &&
      prompts.has(user.request.correlation_id) &&
      !latest.responses.some(isResponseComplete) &&
      end > lastAnchor
    ) {
      if (hint === user) hint = { ...user, earlierEcho: true }
      user = undefined
    }
    if (user) user = reconcileInterruptedEcho(user, exchanges, morePages)
    const id = user?.request.correlation_id
    const echo = user?.interruptedEcho
    replyTo = closed ? undefined : hint
    if (!user && !responses.length) continue
    const index = id ? prompts.get(id) : undefined
    if (
      index === undefined &&
      (end <= lastAnchor || (echo && !morePages && latest?.request))
    ) {
      if (user) replayedEdits.push(user)
      replayedEdits.push(...responses)
      // Keep the following boundary even if that turn has no edits.
      if (!user && end <= lastAnchor && 'request' in messages[end])
        replayedEdits.push(messages[end])
      continue
    }
    let exchange = index === undefined ? undefined : exchanges[index]
    if (!user) {
      // A late edit can also arrive without any echo of the next prompt.
      // Its replay record may be on the edge of a page with no user frame.
      if (edits.length)
        exchange = exchanges.findLast(({ responses }) =>
          responses.some((response) => isEqual(response, edits[0]))
        )
    }
    if (morePages) {
      // Neither a newer prompt nor its completion time identifies the
      // intervening edits. Check every unfamiliar run, including the first.
      const unfamiliar = edits.some((edit) => {
        const run = editRunId(edit)
        return run && (!latest || !hasEditRun(latest, run))
      })
      // A peer can start a live reply while a saved chat has more pages.
      // Show its text and Cancel immediately. Its first unfamiliar edit
      // still needs verification, as does an echo of an interrupted turn.
      const needsPrompt =
        id &&
        (echo ||
          user?.duringEncoding ||
          !latest?.request ||
          !latest.responses.some(isResponseComplete))
      if (unfamiliar || (!exchange?.request && (edits.length || needsPrompt)))
        return {
          waitingForPrompt: messages.filter(
            (frame) =>
              'request' in frame ||
              !earlierCompletion(exchanges, frame.response)
          ),
        }
    }
    if (!user) exchange ??= exchanges.at(-1)
    if (!isMlCopilotUserRequest(exchange?.request)) {
      if (user && !echo) liveMessages.push(user)
      liveMessages.push(...responses)
      continue
    }
    const request = exchange.request
    if (!closed && !user && edits.length)
      replyTo = { type: ZookeeperManagerTransitions.UserReceive, request }
    if (
      user?.request.project_id &&
      request.project_id &&
      user.request.project_id !== request.project_id
    )
      continue
    const past =
      exchange !== exchanges.at(-1) ||
      exchange.responses.some(isResponseComplete)
    const history = exchange.responses.filter(isEdit)
    const matched = history.slice(history.length - editOverlap(history, edits))
    // A matched prompt or batch can arrive in reverse order before the
    // first receipt. Stop at the first new edit to allow intentional undos.
    let next = user && !matched.length ? 0 : history.length
    while (matched.length < edits.length) {
      const edit = edits[matched.length]
      if (!isEqual(history[next], edit)) {
        next = history.findLastIndex((response) => {
          if (!isEqual(response, edit)) return false
          if (user || matched.length) return true
          // An anonymous repeat after a pending live sequence can be an
          // intentional undo. Otherwise respect the earlier replay position
          // even on a fresh opening, where receipts are empty.
          const id = editReceiptId(conversationId, exchange, response)
          return (
            (!!id && editReceipts?.has(id)) ||
            !editReceipts?.pending?.(
              request.correlation_id,
              history[history.length - 1]
            )
          )
        })
        if (next < 0) break
      }
      matched.push(history[next++])
    }
    const overlap = matched.length
    if (overlap || (past && edits.length)) {
      replayedEdits.push({
        type: ZookeeperManagerTransitions.UserReceive,
        request: user?.request ?? request,
      })
      // Use the replay references for acknowledgements and for deduplication
      // against any live edits still pending from a failed setup attempt.
      if (past) matched.push(...edits.slice(overlap))
      for (const response of matched) {
        replayedEdits.push({
          type: ZookeeperManagerTransitions.ResponseReceive,
          response,
        })
      }
    }
    if (past) continue
    if (user && !echo) liveMessages.push(user)
    const repeated = new Set(edits.slice(0, overlap))
    for (const frame of responses) {
      if (!repeated.has(frame.response)) liveMessages.push(frame)
    }
  }
  return {
    liveMessages,
    replyTo,
    replayedEdits: replayedEdits.length ? replayedEdits : undefined,
    waitingForPrompt: undefined,
  }
}

export function editOverlap(
  earlier: MlCopilotServerMessage[],
  later: MlCopilotServerMessage[]
) {
  for (let count = Math.min(earlier.length, later.length); count > 0; count--) {
    if (!isEqual(earlier.at(-count), later[0])) continue
    if (isEqual(earlier.slice(-count), later.slice(0, count))) return count
  }
  return 0
}

const fetchAttachmentTransition = {
  guard: 'canFetchAttachment',
  actions: ['markAttachmentLoading', 'sendAttachmentFetch'],
} as const

// A new live prompt supersedes file collection or encoding for the interrupted
// one. An echo of a previously accepted prompt leaves the resume alone.
const replaceInterruptedRequest = {
  guard: 'newUserRequest',
  target: ZookeeperManagerStates.Ready,
  actions: 'receiveUser',
} as const

export const zookeeperManagerMachine = setup({
  types: {
    context: {} as ZookeeperManagerContext,
    input: {} as Pick<
      ZookeeperManagerContext,
      | 'apiToken'
      | 'clientCommands'
      | 'projectPath'
      | 'reasoningModes'
      | 'editReceipts'
    >,
    events: {} as ZookeeperManagerEvents,
  },
  guards: {
    newUserRequest: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.UserReceive)
      return (
        !event.interruptedEcho &&
        !alreadyReceived(context.conversation?.exchanges ?? [], event.request)
      )
    },
    canRetrySetup: ({ context, event }) =>
      !isNonRetryableSetupFailure(event) &&
      context.setupAttempt < NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS,
    hasApiToken: ({ context }) => context.apiToken.trim().length > 0,
    canResumeSetupWithApiToken: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AuthTokenChanged)
      return (
        context.cachedSetup !== undefined && event.apiToken.trim().length > 0
      )
    },
    apiTokenChanged: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AuthTokenChanged)
      return event.apiToken !== context.apiToken
    },
    apiTokenCleared: ({ event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AuthTokenChanged)
      return event.apiToken.trim().length === 0
    },
    isCurrentZookeeperWebSocket: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.ResumeSuperseded)
      return context.ws === event.webSocket
    },
    canFetchAttachment: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AttachmentFetch)

      const key = getZookeeperAttachmentKey(event.attachmentRef)
      const found = context.attachmentFetches[key]

      // prevent duplicate requests
      return (
        context.ws?.readyState === WebSocket.OPEN &&
        found?.status !== 'loading' &&
        found?.status !== 'loaded'
      )
    },
  },
  actions: {
    endClientTurn: ({ context }) => context.clientCommands?.endTurn?.(),
    receiveUser: assign(({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.UserReceive)
      if (event.interruptedEcho) return {}
      const previous = context.conversation?.exchanges ?? []
      const exchanges = appendReceivedUser(previous, event.request)
      if (exchanges === previous) {
        const active = exchanges.at(-1)
        const liveProjectId = event.request.project_id
        if (
          !liveProjectId ||
          !isMlCopilotUserRequest(active?.request) ||
          active.request.project_id ||
          active.liveProjectId ||
          active.request.correlation_id !== event.request.correlation_id ||
          active.responses.some(isResponseComplete)
        )
          return {}
        return {
          conversation: {
            ...context.conversation,
            exchanges: [
              ...exchanges.slice(0, -1),
              { ...active, liveProjectId },
            ],
          },
        }
      }
      context.clientCommands?.endTurn?.()
      return {
        conversation: { ...context.conversation, exchanges },
        awaitingResponse: true,
        canRetryResume: false,
        attachmentsLoadedForCurrentPrompt: true,
        lastMessageId: (context.lastMessageId ?? -1) + 1,
        lastMessageType: undefined,
      }
    }),
    receiveResponse: assign(({ event, context }) => {
      assertEvent(event, [ZookeeperManagerTransitions.ResponseReceive])
      // Buffered frames are delivered one at a time after setup. An earlier
      // frame may have already finished this run and released its outputs.
      const run = editRunId(event.response)
      if (run && finishedRun(context.conversation?.exchanges ?? [], run))
        return {}

      if ('kcl_migration_operation' in event.response) {
        const { operation } = event.response.kcl_migration_operation
        const requestId = binaryToUuid(operation.id)
        const originals = context.migrationOriginals ?? []
        if (
          !context.conversationId ||
          originals.some((item) => item.requestId === requestId)
        )
          return {}
        return {
          migrationOriginals: saveMigrationOriginal(
            context.conversationId,
            originals,
            {
              requestId,
              projectId: operation.project_snapshot.project_id,
              savedAt: Date.now(),
            }
          ),
        }
      }

      if ('attachments_error' in event.response) {
        const { prompt_id, seq, indices, detail } =
          event.response.attachments_error

        const attachmentFetches = { ...context.attachmentFetches }

        for (const index of indices) {
          const key = getZookeeperAttachmentKey({
            prompt_id,
            seq,
            index,
          })

          if (attachmentFetches[key]?.status !== 'loading') {
            continue
          }

          attachmentFetches[key] = {
            status: 'error',
            message: detail,
          }
        }

        // Attachment failures must not change conversation or generation state.
        return { attachmentFetches }
      }

      if ('attachments' in event.response) {
        const attachmentFetches: Record<string, ZookeeperAttachmentFetchState> =
          {
            ...context.attachmentFetches,
          }

        for (const file of event.response.attachments.files) {
          if (file.attachment_ref === undefined) {
            continue
          }

          const key = getZookeeperAttachmentKey(file.attachment_ref)

          attachmentFetches[key] = {
            status: 'loaded',
            file,
          }
        }
        // This early return is needed because attachment response
        // is just a bookkeeping, not a message.
        // It should not create a conversation exchange, increment lastMessageId,
        // change awaitingResponse, or affect active Zookeeper generation.
        return { attachmentFetches }
      }

      const lastMessageId = (context.lastMessageId ?? -1) + 1
      const migrationRequestId = getMigrationRequestIdForError(
        context,
        event.response
      )
      const responseComplete =
        isResponseComplete(event.response) && migrationRequestId === undefined
      if (responseComplete) context.clientCommands?.endTurn?.()

      const conversation: Conversation = {
        exchanges: Array.from(context.conversation?.exchanges ?? []),
      }

      // An admitted migration still sends its completion after an error.
      // Keep both frames on the migration exchange for Restore.
      if ('error' in event.response && migrationRequestId === undefined) {
        const requestId = conversation.exchanges.at(-1)?.migrationRequestId
        if (
          requestId &&
          context.conversationId &&
          !context.migrationOriginals?.some(
            (item) => item.requestId === requestId
          )
        ) {
          forgetUnadmittedMigration(context.conversationId, requestId)
        }
        conversation.exchanges.push({
          responses: [event.response],
          deltasAggregated: '',
        })
        return {
          conversation,
          lastMessageId,
          awaitingResponse: false,
          attachmentsLoadedForCurrentPrompt: true,
          pendingBackendShutdown: responseComplete
            ? false
            : context.pendingBackendShutdown,
        }
      }

      if (isAttachmentsLoadedMessage(event.response)) {
        return {
          lastMessageId,
          attachmentsLoadedForCurrentPrompt: true,
          awaitingResponse: context.awaitingResponse,
          pendingBackendShutdown: responseComplete
            ? false
            : context.pendingBackendShutdown,
        }
      }

      let lastExchange: Exchange | undefined =
        conversation.exchanges[conversation.exchanges.length - 1]

      if (lastExchange === undefined) {
        lastExchange = {
          responses: [event.response],
          deltasAggregated: '',
        }
        conversation.exchanges.push(lastExchange)

        // OPTIMIZATION: `delta` responses are aggregated instead
        // of being included in the responses list.
      } else if ('delta' in event.response) {
        lastExchange.deltasAggregated += event.response.delta.delta
      } else if ('activity' in event.response) {
        conversation.exchanges[conversation.exchanges.length - 1] = {
          ...lastExchange,
          responses: [...lastExchange.responses, event.response],
        }
      } else {
        if (migrationRequestId)
          lastExchange.migrationRequestId = migrationRequestId
        if (responseComplete || isEdit(event.response))
          lastExchange.liveProgress = true
        lastExchange.responses.push(event.response)
      }

      let migrationOriginals = context.migrationOriginals
      if ('end_of_stream' in event.response) {
        const { id, whole_response: wholeResponse } =
          event.response.end_of_stream
        conversation.exchanges[conversation.exchanges.length - 1] =
          compactAppliedEdits(
            wholeResponse
              ? { ...lastExchange, deltasAggregated: wholeResponse }
              : lastExchange,
            context.conversationId
          )
        if (
          lastExchange.migrationRequestId &&
          id &&
          context.conversationId &&
          migrationOriginals
        ) {
          const original = migrationOriginals.find(
            (item) => item.requestId === lastExchange.migrationRequestId
          )
          if (original)
            migrationOriginals = saveMigrationOriginal(
              context.conversationId,
              migrationOriginals,
              { ...original, promptId: binaryToUuid(id) }
            )
        }
      }

      // This sucks but must be done because we can't
      // enumerate the message types.
      const r = event.response
      const ts: TypeVariant<MlCopilotServerMessage>[] = [
        'info',
        'error',
        'end_of_stream',
        'session_data',
        'conversation_id',
        'delta',
        'tool_output',
        'reasoning',
        'activity',
        'files',
        'replay',
      ]
      const lastMessageType: TypeVariant<MlCopilotServerMessage> | undefined =
        ts.find((t) => t in r)

      // Defensive: possible we hit messages we don't handle -
      // don't add to context!
      if (lastMessageType === undefined) {
        return context
      }

      // Only live results count. Replay can contain successes from earlier attempts.
      const activity = parseZookeeperActivity(event.response)
      return {
        conversation,
        lastMessageId,
        lastMessageType,
        canRetryResume:
          context.canRetryResume ||
          (context.awaitingResponse &&
            activity?.kind === 'tool' &&
            activity.status === 'completed' &&
            activity.ok === true),
        migrationOriginals,
        awaitingResponse: responseComplete ? false : context.awaitingResponse,
        attachmentsLoadedForCurrentPrompt: responseComplete
          ? true
          : context.attachmentsLoadedForCurrentPrompt,
        pendingBackendShutdown: responseComplete
          ? false
          : context.pendingBackendShutdown,
      }
    }),
    refreshClientTurn: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AuthTokenChanged)
      const commands = context.clientCommands
      // Withdraw pending decisions, but keep approved results on a verified
      // same-account refresh. Logout and account changes end the turn.
      if (
        event.apiToken.trim() &&
        commands?.detach &&
        commands.refreshToken?.()
      )
        commands.detach()
      else commands?.endTurn?.()
    },
    assignApiToken: assign(({ event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AuthTokenChanged)
      return { apiToken: event.apiToken }
    }),
    toastError: ({ event, context }) => {
      console.error(event)
      const error = xstateEventError(event)
      if (!isErr(error)) return

      reportZookeeperClientError({
        code: ClientErrorCode.ZookeeperActorError,
        error,
        dedupeKey: `ZookeeperManagerMachine:actor-error:${event.type}:${error.message}`,
        extra: {
          eventType: event.type,
          ...zookeeperErrorContext(context),
        },
      })
      toast.error(error.message)
    },
    reportTerminalSetupFailure: ({ event, context }) => {
      const rejectedValue = 'error' in event ? event.error : undefined
      const error = isErr(rejectedValue)
        ? rejectedValue
        : new Error(
            typeof rejectedValue === 'string' && rejectedValue.length > 0
              ? rejectedValue
              : terminalSetupFailureMessage(context, event)
          )
      reportZookeeperClientError({
        code: ClientErrorCode.ZookeeperSetupError,
        error,
        extra: {
          eventType: event.type,
          terminal: true,
          setupAttempt: context.setupAttempt,
          setupFailureReason:
            getSetupFailureReason(event) ?? context.setupFailureReason,
          accessDeniedCode:
            getSetupAccessDeniedCode(event) ?? context.accessDeniedCode,
          rejectedValue:
            rejectedValue !== undefined && !isErr(rejectedValue)
              ? String(rejectedValue)
              : undefined,
          ...zookeeperErrorContext(context),
        },
      })
    },
    handleAbruptClose: assign(({ event, context }) => {
      assertEvent(event, [
        ZookeeperManagerTransitions.AbruptClose,
        ZookeeperManagerTransitions.ResumeSuperseded,
      ])
      const closeReason =
        event.type === ZookeeperManagerTransitions.AbruptClose
          ? event.closeReason
          : undefined
      const accessDeniedCode =
        event.type === ZookeeperManagerTransitions.AbruptClose
          ? event.accessDeniedCode
          : undefined
      logZookeeperDisconnect('machine handling abrupt websocket close', {
        closeReason,
        resumeSuperseded:
          event.type === ZookeeperManagerTransitions.ResumeSuperseded,
        ...zookeeperErrorContext(context),
      })
      if (closeReason && accessDeniedCode === undefined) {
        toast.error(closeReason)
      }
      const resumeBlocked =
        event.type === ZookeeperManagerTransitions.ResumeSuperseded ||
        !!event.completedEdit ||
        closeReason === ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON
      return {
        abruptlyClosed: true,
        resumeBlocked,
        completionBeforeRecheck:
          event.type === ZookeeperManagerTransitions.AbruptClose
            ? event.completedEdit
            : undefined,
        canRetryResume: !resumeBlocked && context.canRetryResume,
        replayNextCursor: undefined,
        replayPageRequestId: undefined,
        replayPageError: undefined,
        setupFailed: accessDeniedCode !== undefined,
        setupFailureReason: undefined,
        accessDeniedCode,
        closeReason,
      }
    }),
    handleNetworkOffline: assign(({ context }) => {
      logZookeeperDisconnect('browser reported network offline', {
        ...zookeeperErrorContext(context),
      })
      return {
        abruptlyClosed: true,
        waitingForPrompt: context.setupEdits ?? context.waitingForPrompt,
        setupEdits: undefined,
        replayNextCursor: undefined,
        replayPageRequestId: undefined,
        replayPageError: undefined,
        setupFailed: false,
        setupFailureReason: undefined,
        accessDeniedCode: undefined,
        closeReason: 'No internet connection.',
      }
    }),
    prepareSetupRetry: assign(({ event, context }) => {
      return {
        setupAttempt: context.setupAttempt + 1,
        waitingForPrompt: context.setupEdits,
        setupEdits: undefined,
        useLegacyReplay:
          context.useLegacyReplay ||
          ('error' in event &&
            event.error instanceof ZookeeperReplayPaginationUnavailableError),
        setupFailureReason:
          getSetupFailureReason(event) ?? context.setupFailureReason,
        accessDeniedCode:
          getSetupAccessDeniedCode(event) ?? context.accessDeniedCode,
        cachedSetup: { ...context.cachedSetup },
      }
    }),
    markSetupFailed: assign(({ context, event }) => {
      const setupFailureReason =
        getSetupFailureReason(event) ?? context.setupFailureReason
      const accessDeniedCode =
        getSetupAccessDeniedCode(event) ?? context.accessDeniedCode
      const closeReason = terminalSetupFailureMessage(context, event)
      logZookeeperDisconnect('conversation setup attempts exhausted', {
        ...zookeeperErrorContext(context),
        setupAttempt: context.setupAttempt,
        setupFailureReason,
        accessDeniedCode,
      })
      return {
        abruptlyClosed: true,
        setupFailed: true,
        waitingForPrompt: context.setupEdits,
        setupEdits: undefined,
        setupFailureReason,
        accessDeniedCode,
        closeReason,
      }
    }),
    handleBackendShutdown: assign(({ context }) => {
      logZookeeperDisconnect('received backend shutdown message', {
        awaitingResponse: context.awaitingResponse,
        pendingBackendShutdown: context.pendingBackendShutdown,
        conversationId: context.conversationId,
        lastMessageType: context.lastMessageType,
      })
      if (context.awaitingResponse) {
        return { pendingBackendShutdown: true }
      }
      return {}
    }),
    assignModeOptions: assign(({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.ModesReceive)
      return {
        defaultMode: event.defaultMode ?? context.defaultMode,
        modeOptions: event.modeOptions,
      }
    }),
    disconnectIfIdle: ({ context }) => {
      if (!context.awaitingResponse) {
        logZookeeperDisconnect(
          'closing websocket because backend shutdown arrived while idle',
          {
            conversationId: context.conversationId,
            lastMessageType: context.lastMessageType,
            readyState: getWebSocketReadyStateLabel(context.ws?.readyState),
          }
        )
        context.ws?.close()
      }
    },
    disconnectIfPendingBackendShutdown: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.ResponseReceive)
      if (
        context.pendingBackendShutdown &&
        isResponseComplete(event.response) &&
        getMigrationRequestIdForError(context, event.response) === undefined
      ) {
        logZookeeperDisconnect(
          'closing websocket because backend shutdown was pending and response stream completed',
          {
            conversationId: context.conversationId,
            lastMessageType: context.lastMessageType,
            responseType: Object.keys(event.response),
            readyState: getWebSocketReadyStateLabel(context.ws?.readyState),
          }
        )
        context.ws?.close()
      }
    },
    prepareSetup: assign(({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.CacheSetupAndConnect)
      closeZookeeperWebSocket(context.ws)

      return {
        ws: undefined,
        replyTo: undefined,
        abruptlyClosed: false,
        resumeBlocked: false,
        setupFailed: false,
        setupAttempt: 1,
        waitingForPrompt: undefined,
        submittedFiles:
          event.conversationId === context.conversationId
            ? context.submittedFiles
            : undefined,
        completionBeforeRecheck:
          event.conversationId === context.conversationId
            ? context.completionBeforeRecheck
            : undefined,
        setupEdits: undefined,
        setupFailureReason: undefined,
        accessDeniedCode: undefined,
        closeReason: undefined,
        lastMessageId: undefined,
        lastMessageType: undefined,
        conversation: undefined,
        useLegacyReplay: false,
        replayNextCursor: undefined,
        replayPageRequestId: undefined,
        replayPageError: undefined,
        conversationId: event.conversationId || undefined,
        defaultMode: undefined,
        modeOptions: undefined,
        awaitingResponse: false,
        attachmentsLoadedForCurrentPrompt: true,
        attachmentFetches: {},
        replayAttachmentIds: {},
        pendingBackendShutdown: false,
        cachedSetup: {
          refParentSend: event.refParentSend,
          conversationId: event.conversationId,
          interruptedRequestId: event.interruptedRequestId,
          activeExchangeStartedAt:
            context.conversation?.exchanges.findLast((exchange) =>
              isMlCopilotUserRequest(exchange.request)
            )?.startedAt ?? context.cachedSetup?.activeExchangeStartedAt,
        },
      }
    }),
    markAttachmentLoading: assign(({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AttachmentFetch)

      const key = getZookeeperAttachmentKey(event.attachmentRef)
      const pending: ZookeeperAttachmentFetchState = {
        status: 'loading',
        attachmentId: context.replayAttachmentIds[key],
      }

      return {
        attachmentFetches: { ...context.attachmentFetches, [key]: pending },
      }
    }),

    sendAttachmentFetch: ({ context, event }) => {
      assertEvent(event, ZookeeperManagerTransitions.AttachmentFetch)

      if (context.ws?.readyState !== WebSocket.OPEN) {
        return
      }

      const attachmentId =
        context.replayAttachmentIds[
          getZookeeperAttachmentKey(event.attachmentRef)
        ]
      if (attachmentId) {
        const request: Extract<
          MlCopilotClientMessage,
          { type: 'fetch_attachment_by_id' }
        > = {
          type: 'fetch_attachment_by_id',
          attachment_id: attachmentId,
        }
        context.ws.send(JSON.stringify(request))
        return
      }

      const { prompt_id, seq, index } = event.attachmentRef

      const request: Extract<
        MlCopilotClientMessage,
        { type: 'fetch_attachments' }
      > = {
        type: 'fetch_attachments',
        prompt_id,
        seq,
        indices: [index],
        supports_attachments_error: true,
      }

      context.ws.send(JSON.stringify(request))
    },
    clearCacheSetup: assign({
      cachedSetup: undefined,
    }),
  },
  actors: {
    [ZookeeperManagerStates.Setup]: fromPromise(async function (
      args: XSInput<ZookeeperManagerStates.Setup>
    ): Promise<ZookeeperConnectionSetupResult> {
      assertEvent(args.input.event, ZookeeperManagerStates.Setup)

      // On future reenters of this actor it will not have args.input.event
      // You must read from the context for the cached conversationId
      const maybeConversationId =
        args.input.context?.cachedSetup?.conversationId ??
        args.input.context?.conversationId
      // Always read refParentSend from the input event — the parent's invoke
      // input function sets it to `args.self.send` on every (re)entry, so it
      // is reliable. cachedSetup.refParentSend is cleared after the first
      // successful setup (clearCacheSetup), which would otherwise leave the
      // message handler unable to dispatch on reconnects.
      const theRefParentSend = args.input.event.refParentSend

      const url = withZookeeperWebSocketURL(maybeConversationId, {
        useLegacyReplay: args.input.context.useLegacyReplay,
        includeAttachmentIds: true,
      })
      const conversationId =
        args.input.context.conversationId ?? args.input.event.conversationId

      // Defensive: if there's already an open connection, close it.
      closeZookeeperWebSocket(args.input.context.ws)

      const ws = await Socket(
        WebSocket,
        url,
        args.input.context.apiToken,
        args.signal
      )
      ws.binaryType = 'arraybuffer'

      logZookeeperDisconnect('websocket opened and authenticated', {
        conversationId,
        url,
        readyState: getWebSocketReadyStateLabel(ws.readyState),
      })

      const maybeReplayedExchanges: Exchange[] = []
      const liveMessages: LiveMessage[] = []
      let replayNextCursor: string | undefined
      let replayAttachmentIds: Record<string, string> = {}
      const reasoningModes =
        args.input.context.reasoningModes ?? createReasoningModes()
      let setupResolved = false

      return await new Promise<ZookeeperConnectionSetupResult>(
        (onFulfilled, onRejected) => {
          let devCalledClose = false
          let attemptCanceled = false

          // Any WS protocol messages will trigger the `api` heartbeat update.
          let timeoutStartedAt: number | undefined
          let previousBufferedAmount = 0
          const pingIntervalId = setInterval(() => {
            if (ws.readyState !== WebSocket.OPEN) {
              return
            }
            const now = Date.now()
            const bufferedAmount = ws.bufferedAmount
            const uploadStarted =
              bufferedAmount > 0 && previousBufferedAmount === 0
            const uploadProgressed = bufferedAmount < previousBufferedAmount

            // Reset on upload progress, including when the queue empties.
            if (uploadStarted || uploadProgressed) {
              timeoutStartedAt = undefined
            }
            previousBufferedAmount = bufferedAmount
            // While bytes are queued, start the timeout if it isn't already running.
            if (bufferedAmount > 0) {
              timeoutStartedAt ??= now
            }
            if (timeoutStartedAt !== undefined) {
              const timeoutElapsed = now - timeoutStartedAt
              if (timeoutElapsed >= ZOOKEEPER_HEARTBEAT_TIMEOUT_MS) {
                if (
                  timeoutElapsed - ZOOKEEPER_HEARTBEAT_TIMEOUT_MS <=
                  ZOOKEEPER_HEARTBEAT_TIMER_DRIFT_GRACE_MS
                ) {
                  clearInterval(pingIntervalId)
                  logZookeeperDisconnect('websocket heartbeat timed out', {
                    conversationId,
                    readyState: getWebSocketReadyStateLabel(ws.readyState),
                  })
                  theRefParentSend({
                    type: ZookeeperManagerTransitions.AbruptClose,
                    closeReason: 'Zookeeper connection timed out.',
                  })
                  return
                }
                timeoutStartedAt = undefined
              }
            }
            if (bufferedAmount > 0) {
              return
            }
            ws.send(JSON.stringify({ type: 'ping' }))
            timeoutStartedAt ??= now
          }, ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
          const cancelSetupAttempt = () => {
            if (attemptCanceled) {
              return
            }
            attemptCanceled = true
            devCalledClose = true
            clearInterval(pingIntervalId)
            ws.close()
          }
          args.signal.addEventListener('abort', cancelSetupAttempt, {
            once: true,
          })
          if (args.signal.aborted) {
            cancelSetupAttempt()
            onRejected(new Error('Zookeeper conversation setup was canceled'))
            return
          }

          ws.addEventListener('error', function (event: Event) {
            if (attemptCanceled) {
              return
            }
            logZookeeperDisconnect('websocket error event received', {
              conversationId,
              readyState: getWebSocketReadyStateLabel(ws.readyState),
              eventType: event.type,
            })
          })

          ws.addEventListener('message', function (event: MessageEvent<any>) {
            if (attemptCanceled) {
              return
            }
            timeoutStartedAt = undefined

            let response: unknown
            if (!isString(event.data)) {
              const binaryData = new Uint8Array(event.data)
              try {
                response = decodeZookeeperSocketMessage(binaryData)
              } catch (msgpackError) {
                console.error(
                  'failed to deserialize binary websocket message',
                  {
                    msgpackError,
                  }
                )
                if (!isErr(msgpackError)) return

                reportZookeeperClientError({
                  code: ClientErrorCode.ZookeeperWebsocketBinaryDecodeError,
                  error: msgpackError,
                  dedupeKey: `ZookeeperManagerMachine:binary-decode:${String(conversationId)}:${msgpackError.message}`,
                  extra: {
                    ...zookeeperErrorContext(args.input.context),
                    conversationId,
                    byteLength: binaryData.byteLength,
                    readyState: getWebSocketReadyStateLabel(ws.readyState),
                  },
                })
                return
              }
            } else {
              try {
                response = decodeZookeeperSocketMessage(event.data)
              } catch (e: unknown) {
                console.error(e)
                if (!isErr(e)) return

                reportZookeeperClientError({
                  code: ClientErrorCode.ZookeeperWebsocketJsonParseError,
                  error: e,
                  dedupeKey: `ZookeeperManagerMachine:json-parse:${String(conversationId)}:${e.message}`,
                  extra: {
                    ...zookeeperErrorContext(args.input.context),
                    conversationId,
                    dataLength: event.data.length,
                    readyState: getWebSocketReadyStateLabel(ws.readyState),
                  },
                })
                return
              }
            }

            if (!setupResolved) {
              theRefParentSend({
                type: ZookeeperManagerTransitions.SetupProgress,
              })
            }

            if (
              args.input.context.clientCommands?.handleRequest(ws, response)
            ) {
              return
            }

            // Other sockets' accepted prompts are client frames, not replies.
            if (isRecord(response) && 'type' in response) {
              if (!isMlCopilotUserRequest(response)) return
              // The original request may still be on an older replay page.
              // A live echo must not replace the turn we're recovering.
              const frame: LiveMessage = {
                type: ZookeeperManagerTransitions.UserReceive,
                request: response,
                interruptedEcho:
                  !!response.correlation_id &&
                  response.correlation_id ===
                    args.input.context.cachedSetup?.interruptedRequestId,
              }
              if (!setupResolved) {
                if (repeatedFrame(liveMessages, response)) return
                liveMessages.push(frame)
              } else
                theRefParentSend({
                  type: ZookeeperManagerTransitions.SocketFrame,
                  webSocket: ws,
                  frame,
                })
              return
            }

            const modesResult = parseMlCopilotModesResult(response)
            if (modesResult !== null) {
              reasoningModes.receive(ws, modesResult)
              return
            }

            if (isBackendShutdownMessage(response)) {
              logZookeeperDisconnect('server sent backend_shutdown', {
                backendShutdownReason: response.backend_shutdown.reason,
                conversationId,
                lastMessageType: args.input.context.lastMessageType,
                readyState: getWebSocketReadyStateLabel(ws.readyState),
              })
              if (theRefParentSend) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.BackendShutdown,
                })
              }
              return
            }

            if (isMlCopilotAccessDeniedMessage(response)) {
              const { access_denied: accessDenied } = response
              if (setupResolved) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.AbruptClose,
                  closeReason: accessDenied.detail,
                  accessDeniedCode: accessDenied.code,
                })
              } else {
                cancelSetupAttempt()
                onRejected(
                  new ZookeeperSetupConnectionError(
                    accessDenied.detail,
                    accessDenied.detail,
                    accessDenied.code,
                    accessDenied.retryable
                  )
                )
              }
              return
            }

            if (
              isRecord(response) &&
              'zookeeper_recovery_tool_output' in response
            )
              return
            if (!isMlCopilotServerMessage(response)) return

            if (
              'attachment_by_id' in response ||
              'attachment_by_id_error' in response
            ) {
              const result =
                'attachment_by_id' in response
                  ? response.attachment_by_id
                  : response.attachment_by_id_error
              if (
                setupResolved &&
                isRecord(result) &&
                typeof result.attachment_id === 'string' &&
                ('file' in result
                  ? isRecord(result.file)
                  : typeof result.detail === 'string')
              ) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.AttachmentByIdReceive,
                  webSocket: ws,
                  result,
                })
              }
              return
            }

            const replay = parseReplayResponse(response)
            if (replay?.type === 'page') {
              const { page } = replay
              if (setupResolved) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.ReplayPageReceive,
                  webSocket: ws,
                  page,
                })
                return
              }
              if (page.request_id != null) return
              if (page.conversation_id !== maybeConversationId) {
                cancelSetupAttempt()
                onRejected(
                  new ZookeeperSetupConnectionError(
                    'Replay page belongs to another conversation',
                    ZOOKEEPER_REPLAY_SETUP_FAILURE_REASON
                  )
                )
                return
              }
              try {
                appendReplayMessages(maybeReplayedExchanges, page.messages)
              } catch (error) {
                cancelSetupAttempt()
                onRejected(
                  new ZookeeperSetupConnectionError(
                    isErr(error)
                      ? error.message
                      : 'Failed to decode replay page',
                    ZOOKEEPER_REPLAY_SETUP_FAILURE_REASON
                  )
                )
                return
              }
              replayNextCursor = page.next_cursor ?? undefined
              replayAttachmentIds = collectReplayAttachmentIds(
                page.attachment_ids
              )
              return
            }

            if (replay?.type === 'error') {
              const { error } = replay
              if (setupResolved) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.ReplayPageError,
                  webSocket: ws,
                  pageError: error,
                })
                return
              }
              if (error.request_id === undefined) {
                cancelSetupAttempt()
                if (error.code === 'unavailable') {
                  onRejected(
                    new ZookeeperReplayPaginationUnavailableError(error.detail)
                  )
                  return
                }
                onRejected(
                  new ZookeeperSetupConnectionError(
                    error.detail,
                    ZOOKEEPER_REPLAY_SETUP_FAILURE_REASON
                  )
                )
              }
              return
            }

            if ('replay_page' in response || 'replay_page_error' in response)
              return

            // Ignore the authorization bug
            if (
              'error' in response &&
              response.error.detail ===
                'Please send `{ headers: { Authorization: "Bearer <token>" } }` over this websocket.'
            )
              return

            // Ignore the session data
            if ('session_data' in response) {
              return
            }

            // Ignore pong
            if ('pong' in response) {
              return
            }

            if (
              'error' in response &&
              (response.error.detail.includes(
                ZookeeperSetupErrors.ConversationNotFound
              ) ||
                response.error.detail.includes(
                  ZookeeperSetupErrors.InvalidConversationId
                ))
            ) {
              logZookeeperDisconnect(
                'closing websocket because conversation replay/setup is invalid',
                {
                  errorDetail: response.error.detail,
                  conversationId,
                  readyState: getWebSocketReadyStateLabel(ws.readyState),
                }
              )
              cancelSetupAttempt()
              onRejected(ZookeeperSetupErrors.ConversationNotFound)
              return
            }

            // If it's a replay, we'll unravel it and process as if they are real
            // messages being sent from the server.
            if (replay?.type === 'legacy') {
              appendReplayMessages(maybeReplayedExchanges, replay.messages)
            }

            // Fanout may arrive while replay/setup is still completing.
            if (
              !setupResolved &&
              !('conversation_id' in response) &&
              !('replay' in response)
            ) {
              // Even a completion can precede the replay page containing its
              // prompt. Keep live frames in order and apply them to the replay.
              if (repeatedFrame(liveMessages, response)) return
              liveMessages.push({
                type: ZookeeperManagerTransitions.ResponseReceive,
                response,
              })
              // A failed attempt never publishes liveMessages. Retain the
              // edits and their prompt boundaries for verification on retry.
              if (
                'tool_output' in response &&
                isSuccessfulKclEdit(response.tool_output.result)
              ) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.SetupProgress,
                  edits: liveMessages.slice(),
                })
              }
              return
            }

            // We're only considered setup when a conversation_id is assigned
            // to us. That means data is being stored and the system is ready.
            if ('conversation_id' in response) {
              // Replay skips deltas. Even a fresh connection needs the older
              // prompt before it can treat this saved chat as empty or ready.
              if (replayNextCursor && !maybeReplayedExchanges.length) {
                maybeReplayedExchanges.push({
                  responses: [],
                  deltasAggregated: '',
                })
              }
              const activeExchange = maybeReplayedExchanges.findLast(
                (exchange) => isMlCopilotUserRequest(exchange.request)
              )
              if (activeExchange) {
                activeExchange.startedAt =
                  args.input.context.cachedSetup?.activeExchangeStartedAt
              }
              const completionBeforeRecheck = restoreRecheckedCompletion(
                maybeReplayedExchanges,
                args.input.context.completionBeforeRecheck,
                !!replayNextCursor
              )

              setupResolved = true
              args.signal.removeEventListener('abort', cancelSetupAttempt)
              onFulfilled({
                ...joinLiveEdits(
                  maybeReplayedExchanges,
                  liveMessages,
                  !!replayNextCursor,
                  args.input.context
                ),
                completionBeforeRecheck,
                abruptlyClosed: false,
                lastMessageId: undefined,
                lastMessageType: undefined,
                cachedSetup: undefined,
                conversation: {
                  exchanges: maybeReplayedExchanges,
                },
                conversationId: response.conversation_id.conversation_id,
                cloudProjectSave:
                  response.conversation_id.cloud_project_save === true,
                replayNextCursor,
                replayAttachmentIds,
                ...reasoningModes.current.peek(),
                ws,
              })

              return
            }

            if (theRefParentSend) {
              theRefParentSend({
                type: ZookeeperManagerTransitions.SocketFrame,
                webSocket: ws,
                frame: {
                  type: ZookeeperManagerTransitions.ResponseReceive,
                  response,
                },
              })
            } else {
              cancelSetupAttempt()
              onRejected(ZookeeperSetupErrors.NoRefParentSend)
            }
          })

          const stopModes = reasoningModes.current.subscribe((result) => {
            if (!result || !setupResolved || attemptCanceled) return
            theRefParentSend?.({
              type: ZookeeperManagerTransitions.ModesReceive,
              ...result,
            })
          })
          reasoningModes.connectProject(ws)
          args.input.context.clientCommands?.advertise(ws)

          ws.addEventListener('close', function (event: CloseEvent) {
            stopModes()
            clearInterval(pingIntervalId)
            attemptCanceled = true
            const intentionallyClosed = intentionalZookeeperCloses.has(ws)
            if (intentionallyClosed) {
              intentionalZookeeperCloses.delete(ws)
            }

            logZookeeperDisconnect('websocket close event received', {
              code: event.code,
              reason: event.reason,
              wasClean: event.wasClean,
              devCalledClose,
              intentionallyClosed,
              conversationId,
              lastMessageType: args.input.context.lastMessageType,
              readyState: getWebSocketReadyStateLabel(ws.readyState),
            })

            if (intentionallyClosed) {
              return
            }

            if (devCalledClose) {
              return
            }

            if (!setupResolved) {
              onRejected(
                new ZookeeperSetupConnectionError(
                  `WebSocket closed while loading the Zookeeper conversation (code ${event.code})`,
                  event.code === 1009
                    ? ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON
                    : undefined
                )
              )
              return
            }

            if (theRefParentSend !== undefined) {
              if (event.code === ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE) {
                theRefParentSend({
                  type: ZookeeperManagerTransitions.ResumeSuperseded,
                  webSocket: ws,
                })
                return
              }

              const closeReason =
                event.code === 1009
                  ? ZOOKEEPER_PROJECT_TOO_LARGE_CLOSE_REASON
                  : undefined
              theRefParentSend({
                type: ZookeeperManagerTransitions.AbruptClose,
                closeReason,
              })
            }
          })
        }
      )
    }),
    [ZookeeperManagerTransitions.MessageSend]: fromPromise(async function (
      args: XSInput<ZookeeperManagerTransitions.MessageSend>
    ) {
      const { context, event } = args.input
      const accountId = context.clientCommands?.accountId?.peek()
      if (!isPresent<WebSocket>(context.ws))
        return Promise.reject(new Error('WebSocket not present'))
      if (!isPresent<Conversation>(context.conversation))
        return Promise.reject(new Error('Conversation not present'))

      const projectId = zookeeperProjectId(event.projectForPromptOutput)
      const cloudProject =
        !event.migration &&
        context.cloudProjectSave &&
        event.projectForPromptOutput.cloudProjectId &&
        event.savedCloudRevision
          ? {
              project_id: projectId,
              expected_revision: event.savedCloudRevision,
            }
          : undefined
      const correlation = createZookeeperCorrelation(
        event.engineApiCallId,
        event.promptId
      )
      if (!event.migration && context.conversationId)
        context.clientCommands?.capturePromptOrigin?.(
          correlation.correlation_id,
          context.conversationId,
          event.originTabId
        )
      const requestData = await constructZookeeperUserPromptRequest({
        conversationId: context.conversationId ?? '',
        ...(event.migration ? { ...event, selections: null } : event),
        applicationProjectDirectory: event.applicationProjectDirectory,
        projectFiles: event.projectFiles,
        includeProjectFiles: !cloudProject,
        artifactGraph: event.artifactGraph,
        projectName: event.projectForPromptOutput.name,
        currentFile: event.fileSelectedDuringPrompting,
        kclVersion: getKclVersion(),
      })
      if (isErr(requestData)) return Promise.reject(requestData)

      const filesAsByteArrays = cloudProject
        ? {}
        : await encodeLegacyCurrentFiles(requestData.files)

      let additionalFiles: MlCopilotFile[] | undefined
      if (event.additionalFiles && event.additionalFiles.length > 0) {
        const [, convertedFiles, conversionErrors] = cleanErrs(
          await Promise.all(event.additionalFiles.map(toMlCopilotFile))
        )
        const conversionError = conversionErrors[0]
        if (conversionError) return Promise.reject(conversionError)
        additionalFiles = convertedFiles
      }

      const request: MlCopilotUserRequest = {
        type: 'user',
        project_id: projectId,
        ...correlation,
        content: requestData.body.prompt ?? '',
        project_name: requestData.body.project_name,
        ...(requestData.body.source_ranges !== undefined
          ? { source_ranges: requestData.body.source_ranges }
          : {}),
        ...(cloudProject
          ? { cloud_project: cloudProject }
          : { current_files: filesAsByteArrays }),
        ...(requestData.activeFile
          ? { active_file: requestData.activeFile }
          : {}),
        ...(event.mode ? { mode: event.mode } : {}),
        ...(additionalFiles ? { additional_files: additionalFiles } : {}),
      }

      let wireRequest: MlCopilotClientMessageWithDiscoveredMode = request
      const cancelled = () =>
        args.signal.aborted ||
        accountId !== context.clientCommands?.accountId?.peek()
      if (cancelled()) return Promise.reject(new Error('Prompt cancelled'))
      if (
        !event.migration &&
        context.clientCommands?.prepareTurn &&
        request.correlation_id
      ) {
        const settings = await context.clientCommands.prepareTurn(
          request.correlation_id,
          context.conversationId ?? '',
          projectId
        )
        if (cancelled()) return Promise.reject(new Error('Prompt cancelled'))
        wireRequest = {
          ...request,
          additional_files: [
            ...(additionalFiles ?? []),
            ...instructionFiles(settings, additionalFiles),
          ],
        }
      }
      if (event.migration) {
        if (!requestData.activeFile) {
          return Promise.reject(
            new Error('No KCL entrypoint selected for migration.')
          )
        }
        wireRequest = {
          type: 'migrate_kcl',
          request: {
            ...event.migration,
            target: '3.0',
            entrypoint: requestData.activeFile,
            current_files: filesAsByteArrays,
          },
        }
      }
      const encodedRequest = msgpackEncode(wireRequest, {
        ignoreUndefined: true,
      })
      if (encodedRequest.byteLength > ZOOKEEPER_MAX_MESSAGE_BYTES) {
        return Promise.reject(new ZookeeperProjectTooLargeError())
      }
      // WebSocket.send silently discards data once closing has started.
      if (context.ws.readyState !== WebSocket.OPEN)
        return Promise.reject(new SocketClosedBeforeSend())
      if (event.canSend && !event.canSend())
        return Promise.reject(new ProjectInputsChanged())
      context.ws.send(encodedRequest)
      recordMigrationRestoreCandidate(
        event.projectForPromptOutput.path,
        event.migration?.request_id
      )
      // A disconnect can lose the admission reply after API has saved the original.
      if (event.migration && context.conversationId) {
        saveMigrationOriginal(
          context.conversationId,
          context.migrationOriginals ?? [],
          {
            requestId: event.migration.request_id,
            projectId: event.migration.project_snapshot.project_id,
            savedAt: Date.now(),
          }
        )
      }

      const exchange: Exchange = {
        request,
        liveProgress: true,
        ...(event.migration && {
          migrationRequestId: event.migration.request_id,
        }),
        responses: [],
        deltasAggregated: '',
        startedAt: new Date(),
      }

      return {
        exchange,
        submittedFiles:
          request.correlation_id && request.current_files
            ? {
                requestId: request.correlation_id,
                projectId,
                files: request.current_files,
              }
            : undefined,
        fileFocusedOnInEditor: event.fileSelectedDuringPrompting.entry,
        projectNameCurrentlyOpened: requestData.body.project_name,
        attachmentsLoadedForCurrentPrompt:
          !event.additionalFiles || event.additionalFiles.length === 0,
      }
    }),
    [ZookeeperManagerStates.ContinueCheck]: fromPromise(async function (
      args: XSInput<ZookeeperManagerStates.ContinueCheck>
    ): Promise<Partial<ZookeeperManagerContext>> {
      const { context, event } = args.input
      if (!isPresent<WebSocket>(context.ws))
        return Promise.reject(new Error('WebSocket not present'))
      if (!isPresent<Conversation>(context.conversation))
        return Promise.reject(new Error('Conversation not present'))

      // If nothing was interrupted move onto the next phase
      if (!hasBeenInterruptedOnLast(context.conversation?.exchanges)) {
        // A turn retained by detach() can finish while the socket is offline.
        if (context.clientCommands?.detach) context.clientCommands.endTurn?.()
        return {
          awaitingResponse: false,
        }
      }

      const commands = context.clientCommands
      const accountId = commands?.accountId?.peek()
      const exchange = context.conversation.exchanges.at(-1)
      const request = exchange?.request
      if (
        event.projectId &&
        zookeeperProjectMatch(
          exchange,
          event.projectId,
          event.projectName,
          event.migrationProjectId
        ) === 'mismatch'
      ) {
        commands?.endTurn?.()
        return Promise.reject(
          new Error('The interrupted turn belongs to another project.')
        )
      }

      const filesAsByteArrays = await encodeLegacyProjectFiles(
        event.projectFiles
      )
      if (!args.signal.aborted && event.canContinue && !event.canContinue())
        return Promise.reject(new ProjectInputsChanged())

      const requestProjectContext: MlCopilotProjectContextRequest = {
        type: 'project_context',
        ...(event.projectId ? { project_id: event.projectId } : {}),
        ...createZookeeperCorrelation(event.engineApiCallId),
        project_name: event.projectName,
        current_files: filesAsByteArrays,
        ...(event.activeFile ? { active_file: event.activeFile } : {}),
      }

      const requestContinue: Extract<
        MlCopilotClientMessage,
        { type: 'system' }
      > = {
        type: 'system',
        command: 'continue',
      }

      const encodedRequest = msgpackEncode(requestProjectContext, {
        ignoreUndefined: true,
      })
      if (encodedRequest.byteLength > ZOOKEEPER_MAX_MESSAGE_BYTES) {
        return Promise.reject(new ZookeeperProjectTooLargeError())
      }
      const cancelled = () =>
        args.signal.aborted ||
        (commands?.accountId &&
          (!accountId || accountId !== commands.accountId.peek()))
      if (cancelled()) return Promise.reject(new Error('Resume cancelled'))
      // Activity is rendered under the original user request. The new
      // project_context correlation only identifies the transport message.
      const previous = retainedSubmission(
        context,
        isMlCopilotUserRequest(request) ? request.correlation_id : undefined,
        event.projectId
      )
      if (
        commands?.prepareTurn &&
        !exchange?.migrationRequestId &&
        isMlCopilotUserRequest(request) &&
        request.correlation_id &&
        context.conversationId &&
        event.projectId &&
        (request.project_id === event.projectId || previous)
      ) {
        // A retry can still need the approval, partial file or final receipt.
        // Explicit cancellation and conversation close end the turn separately.
        const end = () => commands.endTurn?.()
        const interrupt = () => {
          if (commands.detach) commands.detach()
          else end()
        }
        args.signal.addEventListener('abort', interrupt, { once: true })
        try {
          await commands.prepareTurn(
            request.correlation_id,
            context.conversationId,
            event.projectId
          )
        } catch (error) {
          if (!args.signal.aborted) end()
          return Promise.reject(error)
        } finally {
          args.signal.removeEventListener('abort', interrupt)
        }
        if (cancelled()) {
          if (!args.signal.aborted) end()
          return Promise.reject(new Error('Resume cancelled'))
        }
      } else if (commands?.detach) {
        // A replay without its original request identity cannot own a transfer.
        commands.endTurn?.()
      }
      // Preparing workspace commands can also outlive a file change.
      if (event.canContinue && !event.canContinue())
        return Promise.reject(new ProjectInputsChanged())
      if (context.ws.readyState !== WebSocket.OPEN)
        return Promise.reject(new SocketClosedBeforeSend())
      context.ws.send(JSON.stringify(requestContinue))
      context.ws.send(encodedRequest)

      if (previous)
        context.editReceipts?.resume?.(previous.files, filesAsByteArrays)
      return {
        awaitingResponse: true,
        projectNameCurrentlyOpened: event.projectName,
        submittedFiles:
          exchange &&
          isMlCopilotUserRequest(request) &&
          request.correlation_id &&
          event.projectId
            ? {
                requestId: request.correlation_id,
                projectId: event.projectId,
                files: filesAsByteArrays,
                earlier: earlierSubmissions(exchange, previous),
              }
            : undefined,
      }
    }),
    [ZookeeperManagerTransitions.Cancel]: fromPromise(async function (
      args: XSInput<ZookeeperManagerTransitions.Cancel>
    ): Promise<Partial<ZookeeperManagerContext>> {
      const { context } = args.input
      if (!isPresent<WebSocket>(context.ws))
        return Promise.reject(new Error('WebSocket not present'))
      if (!isPresent<Conversation>(context.conversation))
        return Promise.reject(new Error('Conversation not present'))

      const request: Extract<MlCopilotClientMessage, { type: 'system' }> = {
        type: 'system',
        command: 'cancel',
      }
      context.ws.send(JSON.stringify(request))

      return {}
    }),
    [ZookeeperManagerTransitions.Interrupt]: fromPromise(async function (
      args: XSInput<ZookeeperManagerTransitions.Interrupt>
    ): Promise<Partial<ZookeeperManagerContext>> {
      const { context } = args.input
      if (!isPresent<WebSocket>(context.ws))
        return Promise.reject(new Error('WebSocket not present'))
      if (!isPresent<Conversation>(context.conversation))
        return Promise.reject(new Error('Conversation not present'))

      const request: Extract<MlCopilotClientMessage, { type: 'system' }> = {
        type: 'system',
        command: 'interrupt',
      }
      context.ws.send(JSON.stringify(request))

      return {}
    }),
  },
}).createMachine({
  initial: S.Await,
  context: zookeeperDefaultContext,
  exit: (args) => {
    // Make sure the connection is closed.
    closeZookeeperWebSocket(args.context?.ws)
  },
  on: {
    [ZookeeperManagerTransitions.MigrationRestored]: {
      actions: assign(({ context, event }) => {
        const { conversationId, migrationOriginals } = context
        const original = migrationOriginals?.find(
          (item) => item.requestId === event.requestId
        )
        if (!conversationId || !migrationOriginals || !original) return {}
        return {
          migrationOriginals: saveMigrationOriginal(
            conversationId,
            migrationOriginals,
            { ...original, restored: true }
          ),
        }
      }),
    },
    [ZookeeperManagerTransitions.ReplayEditsDelivered]: {
      actions: assign({ replayedEdits: undefined }),
    },
    [ZookeeperManagerTransitions.CheckLiveEdits]: {
      actions: enqueueActions(({ context, event, enqueue, self }) => {
        const { waitingForPrompt: batch, submittedFiles: sent } = context
        const current = context.conversation?.exchanges.at(-1)
        const request = event.latest.request
        // A replay can omit project_id. Only the exact locally submitted
        // correlation ID and matching project can identify this open turn.
        if (
          !batch ||
          !sent ||
          context.ws !== event.webSocket ||
          context.abruptlyClosed ||
          event.webSocket.readyState !== WebSocket.OPEN ||
          !context.awaitingResponse ||
          !current?.liveProgress ||
          !isMlCopilotUserRequest(current.request) ||
          current.request.correlation_id !== sent.requestId ||
          current.request.project_id !== sent.projectId ||
          !isMlCopilotUserRequest(request) ||
          request.correlation_id !== sent.requestId ||
          (request.project_id !== undefined
            ? request.project_id !== sent.projectId
            : request.project_name !== current.request.project_name) ||
          event.latest.responses.some(isResponseComplete)
        )
          return
        const frames: LiveResponse[] = []
        for (const frame of batch) {
          if ('request' in frame) {
            if (
              frame.request.correlation_id !== sent.requestId ||
              (frame.request.project_id &&
                frame.request.project_id !== sent.projectId)
            )
              return
          } else frames.push(frame)
        }
        // Confirm the first live edit in order. Later frames still go
        // through the normal socket checks, including unfamiliar runs.
        const [first, ...rest] = frames
        if (
          !first ||
          !editRunId(first.response) ||
          !isEqual(event.latest.responses.find(isEdit), first.response) ||
          current.responses.some(isEdit) ||
          current.compactedEditRuns?.size
        )
          return
        enqueue.assign({ waitingForPrompt: undefined, replyTo: undefined })
        enqueue.raise(first)
        for (const frame of rest)
          enqueue.sendTo(self, {
            type: ZookeeperManagerTransitions.SocketFrame,
            webSocket: event.webSocket,
            frame,
          })
      }),
    },
    [ZookeeperManagerTransitions.DiscardLateEdits]: {
      guard: ({ context, event }) => context.waitingForPrompt === event.batch,
      actions: enqueueActions(({ context, event, enqueue }) => {
        enqueue.assign({ waitingForPrompt: undefined, replyTo: undefined })
        const { batch } = event
        const prompt = batch.findLast((frame) => 'request' in frame)
        const exchanges = context.conversation?.exchanges ?? []
        const rest = prompt ? batch.slice(batch.indexOf(prompt) + 1) : []
        // A live peer can start a new reply while the saved chat is
        // interrupted. Preserve its text and send edits back through
        // the normal socket checks. An echo alone doesn't prove activity.
        const unresolved =
          context.ws &&
          prompt &&
          !prompt.interruptedEcho &&
          prompt.request.correlation_id &&
          !alreadyReceived(exchanges, prompt.request) &&
          !rest.some(
            (frame) => 'response' in frame && isResponseComplete(frame.response)
          )
        if (unresolved && context.ws && prompt) {
          if (
            rest.some(
              (frame) => 'response' in frame && isReplyProgress(frame.response)
            )
          ) {
            enqueue.raise(prompt)
            for (const frame of rest)
              enqueue.raise({
                type: ZookeeperManagerTransitions.SocketFrame,
                webSocket: context.ws,
                frame,
              })
          } else {
            const unconfirmedEdits = rest.filter(
              (frame): frame is LiveResponse =>
                'response' in frame && isEdit(frame.response)
            )
            enqueue.assign({ replyTo: { ...prompt, unconfirmedEdits } })
          }
        }
        if (
          batch.some(
            (frame) =>
              'response' in frame &&
              isEdit(frame.response) &&
              (!unresolved || !rest.includes(frame))
          )
        ) {
          if (context.conversationId && context.editReceipts?.discarded)
            context.editReceipts.discarded(context.conversationId)
          else
            toast.error(
              'Could not verify the late edits. Your saved work was kept.'
            )
        }
      }),
    },
    [ZookeeperManagerTransitions.SocketFrame]: {
      actions: enqueueActions(({ context, event, enqueue, self }) => {
        if (context.ws !== event.webSocket) return
        let { frame } = event
        // Downloads are keyed by attachment reference, independent of the
        // active prompt or any reply still waiting on an older page.
        if ('response' in frame && isAttachmentResponse(frame.response)) {
          enqueue.raise(frame)
          return
        }
        const exchanges = context.conversation?.exchanges ?? []
        const last = exchanges.at(-1)
        if (context.waitingForPrompt) {
          const batch = context.waitingForPrompt
          if (
            'request' in frame &&
            repeatedFrame(
              batch,
              frame.request,
              context.awaitingResponse && isMlCopilotUserRequest(last?.request)
                ? last.request.correlation_id
                : undefined
            )
          )
            return
          if ('response' in frame) {
            const { response } = frame
            if (earlierCompletion(exchanges, response)) return
            if (repeatedFrame(batch, response)) return
            // Text and activity don't authorize file writes. Show them
            // while this prompt's edits wait for project verification.
            const request = last?.request
            if (
              context.awaitingResponse &&
              isMlCopilotUserRequest(request) &&
              isReplyProgress(response) &&
              batch.every((item) =>
                'request' in item
                  ? !!request.correlation_id &&
                    item.request.correlation_id === request.correlation_id
                  : !isResponseComplete(item.response)
              )
            ) {
              enqueue.raise(frame)
              return
            }
          }
          enqueue.assign({
            waitingForPrompt: [...batch, frame],
          })
          return
        }
        const morePages = !!(
          context.replayNextCursor || context.replayPageError
        )
        if ('request' in frame) {
          if (
            context.replyTo?.unconfirmedEdits &&
            samePrompt(context.replyTo, frame.request)
          )
            return
          frame = reconcileInterruptedEcho(frame, exchanges, morePages)
          if (
            morePages &&
            self.getSnapshot().matches({
              [ZookeeperManagerStates.Ready]: {
                [ZookeeperManagerStates.Request]:
                  ZookeeperManagerTransitions.MessageSend,
              },
            })
          )
            frame = { ...frame, duringEncoding: true }
          if (
            morePages &&
            joinLiveEdits(exchanges, [frame], morePages, context)
              .waitingForPrompt
          ) {
            enqueue.assign({ waitingForPrompt: [frame] })
            return
          }
          const seen = alreadyReceived(exchanges, frame.request)
          const earlierEcho =
            seen &&
            isMlCopilotUserRequest(last?.request) &&
            !last.responses.some(isResponseComplete) &&
            last.request.correlation_id !== frame.request.correlation_id
          enqueue.assign({
            replyTo: earlierEcho ? { ...frame, earlierEcho } : frame,
          })
          enqueue.raise(frame)
          return
        }
        const { response } = frame
        const pending = context.replyTo
        if (
          pending?.unconfirmedEdits &&
          !alreadyReceived(exchanges, pending.request)
        ) {
          if (earlierCompletion(exchanges, response)) return
          if (isReplyProgress(response) || isResponseComplete(response)) {
            // Even edits delivered before the first delta must pass the
            // usual project and history checks for the newly active turn.
            const { unconfirmedEdits, ...prompt } = pending
            enqueue.assign({ replyTo: prompt })
            enqueue.raise(prompt)
            for (const edit of unconfirmedEdits)
              enqueue.raise({ ...event, frame: edit })
            enqueue.raise(event)
            return
          }
          if (isEdit(response) && !earlierReply(exchanges, response)) {
            enqueue.assign({
              replyTo: {
                ...pending,
                unconfirmedEdits: [...pending.unconfirmedEdits, frame],
              },
            })
            return
          }
        }
        const run = editRunId(response)
        const finished = run && finishedRun(exchanges, run)
        if (finished && isMlCopilotUserRequest(finished.request)) {
          // A failed save keeps the exact response. Retry at its original
          // position, where receipts protect pending and superseding writes.
          // Never append it to the active reply as a new edit.
          const original = finished.responses.findLast(
            (item) => editRunId(item) === run && isEqual(item, response)
          )
          if (original) {
            enqueue.assign({
              replayedEdits: [
                {
                  type: ZookeeperManagerTransitions.UserReceive,
                  request: finished.request,
                },
                { ...frame, response: original },
              ],
            })
            enqueue.sendTo(self, {
              type: ZookeeperManagerTransitions.ReplayEditsDelivered,
            })
          }
          return
        }
        if (isResponseComplete(response)) enqueue.assign({ replyTo: undefined })
        const earlier = earlierReply(exchanges, response, context.replyTo)
        if (earlier) {
          if (isEdit(response)) {
            enqueue.assign({
              replayedEdits: [earlier, frame],
              replyTo: pending?.unconfirmedEdits ? pending : earlier,
            })
            enqueue.sendTo(self, {
              type: ZookeeperManagerTransitions.ReplayEditsDelivered,
            })
          }
          return
        }
        const prompt = context.replyTo?.earlierEcho
          ? undefined
          : context.replyTo
        // A stale echo alone can't identify a completion by text once
        // the current answer has started streaming.
        if (
          context.replyTo?.earlierEcho &&
          (isEdit(response) || isReplyProgress(response))
        )
          enqueue.assign({ replyTo: undefined })
        const request = last?.request
        const previousPrompt =
          prompt?.request.correlation_id &&
          isMlCopilotUserRequest(request) &&
          (request.correlation_id !== prompt.request.correlation_id ||
            (request.project_id &&
              prompt.request.project_id &&
              request.project_id !== prompt.request.project_id) ||
            last?.responses.some(isResponseComplete))
        // Setup can split a prompt from its edit, or an anonymous edit
        // from its completion. Apply the same matching rules on either side.
        const unknownRun = morePages && run && (!last || !hasEditRun(last, run))
        if (
          isEdit(response) &&
          (previousPrompt || !last?.liveProgress || unknownRun)
        ) {
          // A resumed edit can arrive without another prompt echo. Its run
          // identifies the current turn even when older history is unavailable.
          const continuingRun =
            !prompt &&
            context.awaitingResponse &&
            isMlCopilotUserRequest(request) &&
            request.correlation_id &&
            run &&
            last?.responses.some((item) => editRunId(item) === run)
          const joined = joinLiveEdits(
            exchanges,
            prompt ? [prompt, frame] : [frame],
            morePages && !continuingRun,
            context
          )
          if (joined.waitingForPrompt) {
            enqueue.assign({ waitingForPrompt: joined.waitingForPrompt })
            return
          }
          if (joined.replayedEdits) {
            enqueue.assign({
              replayedEdits: joined.replayedEdits,
              replyTo: joined.replyTo,
            })
            enqueue.sendTo(self, {
              type: ZookeeperManagerTransitions.ReplayEditsDelivered,
            })
            return
          }
        }
        if (!previousPrompt) enqueue.raise(frame)
      }),
    },
    [ZookeeperManagerTransitions.ReplayPageFetch]: {
      actions: enqueueActions(({ context, self, enqueue }) => {
        if (
          !context.replayNextCursor ||
          context.replayPageRequestId ||
          !context.conversation ||
          context.ws?.readyState !== WebSocket.OPEN
        )
          return
        const request = makeReplayPageRequest(context.replayNextCursor)
        try {
          context.ws.send(JSON.stringify(request))
        } catch {
          enqueue.assign({
            replayNextCursor: undefined,
            replayPageError: 'Unable to load older messages. Please reconnect.',
          })
          return
        }
        enqueue.assign({
          replayPageRequestId: request.request_id,
          replayPageError: undefined,
        })
        enqueue.cancel('replay-page-timeout')
        enqueue.sendTo(
          self,
          {
            type: ZookeeperManagerTransitions.ReplayPageTimeout,
            requestId: request.request_id,
          },
          { id: 'replay-page-timeout', delay: ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS }
        )
      }),
    },
    [ZookeeperManagerTransitions.AttachmentByIdReceive]: {
      actions: assign(({ context, event }) => {
        if (context.ws !== event.webSocket) return {}
        const pending = Object.entries(context.attachmentFetches).find(
          ([, fetch]) =>
            fetch.status === 'loading' &&
            fetch.attachmentId === event.result.attachment_id
        )
        if (!pending) return {}

        const [key] = pending
        let next: ZookeeperAttachmentFetchState
        if ('file' in event.result) {
          const { file } = event.result
          next =
            file.attachment_ref &&
            getZookeeperAttachmentKey(file.attachment_ref) === key
              ? { status: 'loaded', file }
              : {
                  status: 'error',
                  message: 'Attachment response did not match the request.',
                }
        } else {
          next = { status: 'error', message: event.result.detail }
        }
        return {
          attachmentFetches: { ...context.attachmentFetches, [key]: next },
        }
      }),
    },
    [ZookeeperManagerTransitions.ReplayPageReceive]: {
      actions: enqueueActions(({ context, event, enqueue, self }) => {
        if (
          !isCurrentReplayRequest(
            context,
            event.webSocket,
            event.page.request_id
          ) ||
          event.page.conversation_id !== context.conversationId ||
          !context.conversation
        )
          return
        enqueue.cancel('replay-page-timeout')
        try {
          const exchanges = prependReplayMessages(
            context.conversation.exchanges,
            event.page.messages
          )
          // Setup inserts an empty exchange for a page of deltas. Once
          // the final page is empty too, the first live echo owns the turn.
          if (
            !event.page.next_cursor &&
            exchanges.length === 1 &&
            !exchanges[0].request &&
            !exchanges[0].responses.length
          )
            exchanges.pop()
          const completionBeforeRecheck = restoreRecheckedCompletion(
            exchanges,
            context.completionBeforeRecheck,
            !!event.page.next_cursor
          )
          const previous = context.conversation.exchanges.at(-1)
          if (previous?.liveProgress && !exchanges.includes(previous)) {
            enqueue.assign({
              awaitingResponse: false,
              replyTo: undefined,
            })
          }
          enqueue.assign({
            completionBeforeRecheck,
            conversation: {
              ...context.conversation,
              exchanges,
            },
            replayNextCursor: event.page.next_cursor ?? undefined,
            replayAttachmentIds: {
              ...context.replayAttachmentIds,
              ...collectReplayAttachmentIds(event.page.attachment_ids),
            },
            replayPageRequestId: undefined,
            replayPageError: undefined,
          })
          if (context.waitingForPrompt) {
            const first = context.waitingForPrompt[0]
            const joined =
              exchanges.at(-1)?.request ||
              (!exchanges.length && first && 'request' in first)
                ? joinLiveEdits(
                    exchanges,
                    context.waitingForPrompt,
                    !!event.page.next_cursor,
                    context
                  )
                : undefined
            // Even when the edit is still unresolved, this page may have
            // identified a completion as belonging to an older answer.
            if (joined?.waitingForPrompt)
              enqueue.assign({ waitingForPrompt: joined.waitingForPrompt })
            if (joined?.liveMessages) {
              const { liveMessages, replayedEdits } = joined
              const [first, ...rest] = liveMessages
              enqueue.assign({
                waitingForPrompt: undefined,
                replayedEdits,
                replyTo: joined.replyTo,
              })
              if (replayedEdits)
                enqueue.sendTo(self, {
                  type: ZookeeperManagerTransitions.ReplayEditsDelivered,
                })
              if (first) enqueue.raise(first)
              for (const message of rest) enqueue.sendTo(self, message)
            } else if (
              !event.page.next_cursor ||
              event.page.next_cursor === context.replayNextCursor
            ) {
              // Keep the live edits for verification on the next connection.
              enqueue.assign({
                replayNextCursor: undefined,
                replayPageError:
                  'Could not identify the project for these edits. Please reconnect.',
              })
            }
          }
        } catch {
          enqueue.assign({
            replayNextCursor: undefined,
            replayPageRequestId: undefined,
            replayPageError: 'Unable to read older messages. Please reconnect.',
          })
        }
      }),
    },
    [ZookeeperManagerTransitions.ReplayPageError]: {
      actions: enqueueActions(({ context, event, enqueue }) => {
        if (
          !isCurrentReplayRequest(
            context,
            event.webSocket,
            event.pageError.request_id
          )
        )
          return
        enqueue.cancel('replay-page-timeout')
        enqueue.assign({
          replayNextCursor:
            event.pageError.code === 'load_failed'
              ? context.replayNextCursor
              : undefined,
          replayPageRequestId: undefined,
          replayPageError: event.pageError.detail,
        })
      }),
    },
    [ZookeeperManagerTransitions.ReplayPageTimeout]: {
      actions: assign(({ context, event }) => {
        if (event.requestId !== context.replayPageRequestId) return {}
        // A timeout doesn't invalidate the cursor. Retry on this socket so
        // live edits are still tied to the exact page that preceded them.
        if (context.waitingForPrompt) {
          return {
            replayPageRequestId: undefined,
            replayPageError:
              'Loading older messages timed out. Load them again to finish saving edits.',
          }
        }
        return {
          replayNextCursor: undefined,
          replayPageRequestId: undefined,
          replayPageError:
            'Loading older messages timed out. Please reconnect.',
        }
      }),
    },
    [ZookeeperManagerTransitions.ResponseReceive]: {
      actions: ['disconnectIfPendingBackendShutdown', 'receiveResponse'],
    },
    [ZookeeperManagerTransitions.UserReceive]: {
      actions: 'receiveUser',
    },
    [ZookeeperManagerTransitions.EditApplied]: {
      actions: assign(({ context, event }) => {
        // Identity fences late acknowledgements after clear/reconnect. An
        // exchange index or message counter can be reused by a new transcript.
        if (
          !('tool_output' in event.response) ||
          !isSuccessfulKclEdit(event.response.tool_output.result) ||
          !context.conversation
        ) {
          return {}
        }
        const exchangeIndex = context.conversation.exchanges.findIndex(
          (exchange) => exchange.responses.includes(event.response)
        )
        const exchange = context.conversation.exchanges[exchangeIndex]
        if (
          !exchange ||
          exchange.appliedEditResponses?.includes(event.response)
        ) {
          return {}
        }
        const exchanges = Array.from(context.conversation.exchanges)
        exchanges[exchangeIndex] = compactAppliedEdits(
          {
            ...exchange,
            appliedEditResponses: [
              ...(exchange.appliedEditResponses ?? []),
              event.response,
            ],
          },
          context.conversationId
        )
        // This is bookkeeping, not a new server message or a completed turn.
        return { conversation: { ...context.conversation, exchanges } }
      }),
    },
    [ZookeeperManagerTransitions.AuthTokenChanged]: {
      actions: ['refreshClientTurn', 'assignApiToken'],
    },
    // Cancel can arrive while a disconnected turn is waiting to resume.
    [ZookeeperManagerTransitions.Cancel]: {
      actions: [
        'endClientTurn',
        assign(({ context }) =>
          context.abruptlyClosed ? { awaitingResponse: false } : {}
        ),
      ],
    },
    [ZookeeperManagerTransitions.ModesReceive]: {
      actions: ['assignModeOptions'],
    },
    [ZookeeperManagerTransitions.AbruptClose]: {
      target: '#zookeeper-abrupt-close',
      actions: [cancel('replay-page-timeout'), 'handleAbruptClose'],
    },
    [ZookeeperManagerTransitions.ResumeSuperseded]: {
      guard: 'isCurrentZookeeperWebSocket',
      target: '#zookeeper-abrupt-close',
      actions: [cancel('replay-page-timeout'), 'handleAbruptClose'],
    },
    [ZookeeperManagerTransitions.NetworkOffline]: {
      target: '#zookeeper-abrupt-close',
      actions: [cancel('replay-page-timeout'), 'handleNetworkOffline'],
    },
  },
  states: {
    [S.Await]: {
      on: {
        [ZookeeperManagerTransitions.CacheSetupAndConnect]: [
          {
            guard: 'hasApiToken',
            target: ZookeeperManagerStates.Setup,
            actions: ['prepareSetup'],
          },
          {
            actions: ['prepareSetup'],
          },
        ],
        [ZookeeperManagerTransitions.AuthTokenChanged]: [
          {
            guard: 'canResumeSetupWithApiToken',
            target: ZookeeperManagerStates.Setup,
            actions: ['refreshClientTurn', 'assignApiToken'],
          },
          {
            actions: ['refreshClientTurn', 'assignApiToken'],
          },
        ],
        ...transitions([ZookeeperManagerStates.Setup]),
      },
    },
    [ZookeeperManagerStates.Setup]: {
      id: 'zookeeper-setup',
      initial: 'waiting-for-progress',
      states: {
        'waiting-for-progress': {
          after: {
            [ZOOKEEPER_SETUP_INACTIVITY_TIMEOUT_MS]: [
              {
                guard: 'canRetrySetup',
                target: '#zookeeper-setup',
                actions: ['prepareSetupRetry'],
                reenter: true,
              },
              {
                target: '#zookeeper-conversation-close',
                actions: ['reportTerminalSetupFailure', 'markSetupFailed'],
              },
            ],
          },
          on: {
            [ZookeeperManagerTransitions.SetupProgress]: {
              target: 'waiting-for-progress',
              reenter: true,
              actions: assign(({ event, context }) => ({
                setupEdits: event.edits ?? context.setupEdits,
              })),
            },
          },
        },
      },
      invoke: {
        input: (args) => {
          return {
            event: {
              type: ZookeeperManagerStates.Setup,
              conversationId:
                'conversationId' in args.event
                  ? args.event.conversationId
                  : undefined,
              refParentSend: args.self.send,
            },
            context: args.context,
          }
        },
        src: ZookeeperManagerStates.Setup,
        onDone: {
          target: ZookeeperManagerStates.WaitForContinueCheck,
          actions: enqueueActions(({ event, context, enqueue, self }) => {
            const { liveMessages, ...output } = event.output
            enqueue.assign({
              ...output,
              setupEdits: undefined,
              migrationOriginals: output.conversationId
                ? readMigrationOriginals(output.conversationId)
                : undefined,
              defaultMode: output.defaultMode ?? context.defaultMode,
              modeOptions: output.modeOptions ?? context.modeOptions,
              setupFailed: false,
              setupAttempt: 0,
              setupFailureReason: undefined,
              accessDeniedCode: undefined,
              awaitingResponse: false,
              attachmentsLoadedForCurrentPrompt: true,
              pendingBackendShutdown: false,
            })
            enqueue('clearCacheSetup')
            if (output.replayedEdits)
              enqueue.sendTo(self, {
                type: ZookeeperManagerTransitions.ReplayEditsDelivered,
              })
            // Mark the live prompt or edit busy before publishing the replay.
            // Publish each response separately so the editor sees every write.
            const [first, ...responses] = liveMessages ?? []
            if (first) enqueue.raise(first)
            for (const message of responses) enqueue.sendTo(self, message)
          }),
        },
        onError: [
          {
            guard: 'canRetrySetup',
            target: ZookeeperManagerStates.Setup,
            actions: ['prepareSetupRetry'],
            reenter: true,
          },
          {
            target: ZookeeperManagerTransitions.ConversationClose,
            actions: ['reportTerminalSetupFailure', 'markSetupFailed'],
          },
        ],
      },
      after: {
        [ZOOKEEPER_SETUP_ATTEMPT_TIMEOUT_MS]: [
          {
            guard: 'canRetrySetup',
            target: '#zookeeper-setup',
            actions: ['prepareSetupRetry'],
            reenter: true,
          },
          {
            target: '#zookeeper-conversation-close',
            actions: ['reportTerminalSetupFailure', 'markSetupFailed'],
          },
        ],
      },
      on: {
        [ZookeeperManagerTransitions.AuthTokenChanged]: [
          {
            guard: 'apiTokenCleared',
            target: S.Await,
            actions: ['endClientTurn', 'assignApiToken'],
          },
          {
            guard: 'apiTokenChanged',
            target: ZookeeperManagerStates.Setup,
            // Account changes dispose the connection. A token refresh on
            // this connection retries the same prompt without spending a retry.
            actions: [
              'refreshClientTurn',
              'assignApiToken',
              assign(({ context }) => ({
                waitingForPrompt: context.setupEdits,
                setupEdits: undefined,
              })),
            ],
            reenter: true,
          },
        ],
        ...transitions([ZookeeperManagerTransitions.ConversationClose]),
        [ZookeeperManagerTransitions.AbruptClose]: [
          {
            guard: 'canRetrySetup',
            target: ZookeeperManagerStates.Setup,
            actions: ['prepareSetupRetry'],
            reenter: true,
          },
          {
            target: ZookeeperManagerTransitions.ConversationClose,
            actions: ['reportTerminalSetupFailure', 'markSetupFailed'],
          },
        ],
        [ZookeeperManagerTransitions.BackendShutdown]: {
          actions: ['handleBackendShutdown', 'disconnectIfIdle'],
        },
      },
    },
    // Must wait because other systems have the data we need for the check.
    [ZookeeperManagerStates.WaitForContinueCheck]: {
      // A disconnect before the resume is sent can retry without new tool
      // progress. ContinueCheck clears this when the send succeeds.
      entry: assign({ canRetryResume: true }),
      on: {
        [ZookeeperManagerTransitions.ResponseReceive]: {
          // Keep the following frames in order too. A completion must not
          // release the opening or drain the queue ahead of these writes.
          guard: ({ context, event }) =>
            (!!context.waitingForPrompt &&
              !isAttachmentResponse(event.response)) ||
            (!!(context.replayNextCursor || context.replayPageError) &&
              !context.conversation?.exchanges.at(-1)?.request &&
              'tool_output' in event.response &&
              isSuccessfulKclEdit(event.response.tool_output.result)),
          actions: assign(({ context, event }) => ({
            waitingForPrompt: [...(context.waitingForPrompt ?? []), event],
          })),
        },
        [ZookeeperManagerTransitions.UserReceive]: [
          {
            guard: ({ context, event }) =>
              !!context.waitingForPrompt ||
              (!!event.interruptedEcho &&
                !!(context.replayNextCursor || context.replayPageError) &&
                !context.conversation?.exchanges.at(-1)?.request),
            actions: assign(({ context, event }) => ({
              waitingForPrompt: [...(context.waitingForPrompt ?? []), event],
            })),
          },
          { guard: ({ event }) => !!event.interruptedEcho },
          replaceInterruptedRequest,
          {
            // A peer can be present in both history and live delivery.
            // Keep the replayed transcript and follow its unfinished reply.
            guard: ({ context, event }) => {
              const exchanges = context.conversation?.exchanges ?? []
              const last = exchanges.at(-1)
              return (
                !!event.request.correlation_id &&
                isMlCopilotUserRequest(last?.request) &&
                last.request.correlation_id === event.request.correlation_id &&
                !last.responses.some(isResponseComplete)
              )
            },
            target: ZookeeperManagerStates.Ready,
            actions: [
              'endClientTurn',
              'receiveUser',
              assign({ awaitingResponse: true, canRetryResume: false }),
            ],
          },
        ],
        ...transitions([
          ZookeeperManagerStates.ContinueCheck,
          ZookeeperManagerTransitions.ConversationClose,
        ]),
        [ZookeeperManagerTransitions.AttachmentFetch]:
          fetchAttachmentTransition,
      },
    },
    [ZookeeperManagerStates.ContinueCheck]: {
      on: {
        [ZookeeperManagerTransitions.UserReceive]: replaceInterruptedRequest,
        [ZookeeperManagerTransitions.ConversationClose]: {
          target: ZookeeperManagerTransitions.ConversationClose,
          actions: 'endClientTurn',
        },
        // Exiting aborts the pending encode or command preparation before send.
        [ZookeeperManagerTransitions.Cancel]: {
          target: ZookeeperManagerStates.WaitForContinueCheck,
          actions: 'endClientTurn',
        },
      },
      invoke: {
        input: (args) => {
          assertEvent(args.event, [ZookeeperManagerStates.ContinueCheck])

          return {
            event: args.event,
            context: args.context,
          }
        },
        src: ZookeeperManagerStates.ContinueCheck,
        onDone: {
          target: ZookeeperManagerStates.Ready,
          actions: [
            assign({
              canRetryResume: false,
              // Continue supersedes old prompt echoes. A partial batch for
              // the resumed prompt can still redeliver earlier edits.
              replyTo({ context }) {
                const request = context.conversation?.exchanges.at(-1)?.request
                if (
                  isMlCopilotUserRequest(request) &&
                  request.correlation_id &&
                  request.correlation_id ===
                    context.replyTo?.request.correlation_id
                )
                  return context.replyTo
              },
              awaitingResponse({ event }) {
                return event.output.awaitingResponse ?? false
              },
              submittedFiles({ context, event }) {
                return event.output.submittedFiles ?? context.submittedFiles
              },
              projectNameCurrentlyOpened({ context, event }) {
                return (
                  event.output.projectNameCurrentlyOpened ??
                  context.projectNameCurrentlyOpened
                )
              },
            }),
          ],
        },
        onError: [
          // Wait for the close reason without declaring the resume sent.
          {
            guard: ({ event }) => event.error instanceof SocketClosedBeforeSend,
          },
          {
            guard: ({ event }) => event.error instanceof ProjectInputsChanged,
            target: ZookeeperManagerStates.WaitForContinueCheck,
          },
          // A failed Continue leaves the transcript and socket intact.
          // Keep the interrupted reply visible so the user can recover.
          {
            guard: ({ context }) =>
              !!context.ws &&
              hasBeenInterruptedOnLast(context.conversation?.exchanges ?? []),
            target: ZookeeperManagerStates.WaitForContinueCheck,
            actions: ['toastError'],
          },
          { target: S.Await, actions: ['toastError'] },
        ],
      },
    },
    [ZookeeperManagerStates.Ready]: {
      type: 'parallel',
      exit: ({ context, event }) => {
        const commands = context.clientCommands
        // Ready also exits during reconnect. Withdraw pending decisions, but
        // keep results already approved for this exchange until replay.
        if (
          commands?.detach &&
          (context.abruptlyClosed ||
            event.type === ZookeeperManagerTransitions.AbruptClose ||
            event.type === ZookeeperManagerTransitions.NetworkOffline)
        )
          commands.detach()
        else commands?.endTurn?.()
      },
      on: {
        [ZookeeperManagerTransitions.BackendShutdown]: {
          actions: ['handleBackendShutdown', 'disconnectIfIdle'],
        },
        [ZookeeperManagerTransitions.AttachmentFetch]:
          fetchAttachmentTransition,
      },
      states: {
        [ZookeeperManagerStates.Response]: {
          initial: S.Await,
          states: {
            [S.Await]: {
              on: {
                ...transitions([
                  ZookeeperManagerTransitions.ResponseReceive,
                  ZookeeperManagerTransitions.ConversationClose,
                ]),
                [ZookeeperManagerTransitions.AbruptClose]: {
                  target: ZookeeperManagerTransitions.AbruptClose,
                  actions: [cancel('replay-page-timeout'), 'handleAbruptClose'],
                },
              },
            },
            [ZookeeperManagerTransitions.ConversationClose]: {
              type: 'final',
            },
            [ZookeeperManagerTransitions.AbruptClose]: {
              type: 'final',
            },
            // Triggered by the WebSocket 'message' event.
            [ZookeeperManagerTransitions.ResponseReceive]: {
              always: {
                target: S.Await,
                actions: [
                  'disconnectIfPendingBackendShutdown',
                  'receiveResponse',
                ],
              },
            },
          },
        },
        [ZookeeperManagerStates.Request]: {
          initial: S.Await,
          states: {
            [S.Await]: {
              on: transitions([
                ZookeeperManagerTransitions.MessageSend,
                ZookeeperManagerTransitions.Cancel,
                ZookeeperManagerTransitions.Interrupt,
                ZookeeperManagerTransitions.ConversationClose,
                ZookeeperManagerTransitions.AbruptClose,
              ]),
            },
            [ZookeeperManagerTransitions.ConversationClose]: {
              type: 'final',
            },
            [ZookeeperManagerTransitions.AbruptClose]: {
              type: 'final',
            },
            [ZookeeperManagerTransitions.MessageSend]: {
              on: {
                [ZookeeperManagerTransitions.UserReceive]: {
                  guard: 'newUserRequest',
                  target: S.Await,
                  actions: 'receiveUser',
                },
                ...transitions([
                  ZookeeperManagerTransitions.AbruptClose,
                  ZookeeperManagerTransitions.ConversationClose,
                ]),
                [ZookeeperManagerTransitions.Cancel]: {
                  target: S.Await,
                  actions: 'endClientTurn',
                },
              },
              entry: assign({
                promptInputsChanged: false,
                isSendingMigration: ({ event }) => {
                  assertEvent(event, ZookeeperManagerTransitions.MessageSend)
                  return event.migration !== undefined
                },
              }),
              exit: assign({ isSendingMigration: false }),
              invoke: {
                input: (args) => {
                  assertEvent(args.event, [
                    ZookeeperManagerTransitions.MessageSend,
                  ])
                  return {
                    event: args.event,
                    context: args.context,
                  }
                },
                src: ZookeeperManagerTransitions.MessageSend,
                onDone: {
                  target: S.Await,
                  actions: [
                    assign(({ event, context }) => {
                      const { exchange, ...updates } = event.output
                      return {
                        ...updates,
                        replyTo: undefined,
                        // Edit acknowledgements can compact earlier exchanges
                        // while this prompt is being prepared.
                        conversation: {
                          ...context.conversation,
                          exchanges: [
                            ...(context.conversation?.exchanges ?? []),
                            exchange,
                          ],
                        },
                        awaitingResponse: true,
                      }
                    }),
                  ],
                },
                onError: [
                  {
                    // Wait for the close event, which carries the reason and
                    // determines whether this prompt can be retried.
                    guard: ({ event }) =>
                      event.error instanceof SocketClosedBeforeSend,
                  },
                  {
                    guard: ({ event }) =>
                      event.error instanceof ProjectInputsChanged,
                    target: S.Await,
                    actions: [
                      'endClientTurn',
                      assign({ promptInputsChanged: true }),
                    ],
                  },
                  { target: S.Await, actions: ['toastError'] },
                ],
              },
            },
            [ZookeeperManagerTransitions.Cancel]: {
              entry: 'endClientTurn',
              on: transitions([
                ZookeeperManagerTransitions.ConversationClose,
                ZookeeperManagerTransitions.AbruptClose,
              ]),
              invoke: {
                input: (args) => {
                  assertEvent(args.event, [ZookeeperManagerTransitions.Cancel])
                  return {
                    event: args.event,
                    context: args.context,
                  }
                },
                src: ZookeeperManagerTransitions.Cancel,
                onDone: {
                  target: S.Await,
                  actions: [],
                },
                onError: { target: S.Await, actions: ['toastError'] },
              },
            },
            [ZookeeperManagerTransitions.Interrupt]: {
              entry: 'endClientTurn',
              invoke: {
                input: (args) => {
                  assertEvent(args.event, [
                    ZookeeperManagerTransitions.Interrupt,
                  ])
                  return {
                    event: args.event,
                    context: args.context,
                  }
                },
                src: ZookeeperManagerTransitions.Interrupt,
                onDone: {
                  target: S.Await,
                  actions: [],
                },
                onError: { target: S.Await, actions: ['toastError'] },
              },
            },
          },
        },
      },
      onDone: {
        target: ZookeeperManagerTransitions.ConversationClose,
      },
    },
    [ZookeeperManagerTransitions.AbruptClose]: {
      id: 'zookeeper-abrupt-close',
      always: {
        target: ZookeeperManagerTransitions.ConversationClose,
      },
    },
    [ZookeeperManagerTransitions.ConversationClose]: {
      id: 'zookeeper-conversation-close',
      always: {
        target: S.Await,
        actions: [
          cancel('replay-page-timeout'),
          ({ context }) => {
            // Close before clearing context so the live socket is still reachable.
            closeZookeeperWebSocket(context.ws)
          },
          assign(({ context }) => {
            if (context.abruptlyClosed) {
              // Keep an edit received before its first text on the same
              // recovery path as edits still waiting on an older page.
              const pending = context.replyTo
              if (!pending?.unconfirmedEdits?.length) return {}
              const { unconfirmedEdits, ...prompt } = pending
              return {
                replyTo: undefined,
                waitingForPrompt: [
                  prompt,
                  ...unconfirmedEdits,
                  ...(context.waitingForPrompt ?? []),
                ],
              }
            }
            // A clean close should not leak connection state into the next chat.
            return {
              waitingForPrompt: undefined,
              submittedFiles: undefined,
              replyTo: undefined,
              completionBeforeRecheck: undefined,
              setupEdits: undefined,
              abruptlyClosed: false,
              setupFailed: false,
              setupAttempt: 0,
              setupFailureReason: undefined,
              accessDeniedCode: undefined,
              conversation: undefined,
              conversationId: undefined,
              useLegacyReplay: false,
              migrationOriginals: undefined,
              replayNextCursor: undefined,
              replayPageRequestId: undefined,
              replayPageError: undefined,
              cachedSetup: undefined,
              lastMessageId: undefined,
              lastMessageType: undefined,
              awaitingResponse: false,
              attachmentsLoadedForCurrentPrompt: true,
              attachmentFetches: {},
              replayAttachmentIds: {},
              pendingBackendShutdown: false,
              closeReason: undefined,
              ws: undefined,
            }
          }),
        ],
      },
    },
  },
})

export type ZookeeperManagerActor = ActorRefFrom<typeof zookeeperManagerMachine>

export function createZookeeperManagerActor(
  apiToken: string,
  clientCommands?: ClientCommandTransport,
  projectPath?: string,
  reasoningModes?: ReasoningModes,
  editReceipts?: EditProgress
): ZookeeperManagerActor {
  return createActor(zookeeperManagerMachine, {
    input: {
      apiToken,
      clientCommands,
      projectPath,
      reasoningModes,
      editReceipts,
    },
  }).start()
}

/**
 * Stop a project-owned Zookeeper session and close its live transport.
 *
 * XState does not run root exit actions when an actor is stopped directly, so
 * runtime owners must close the resolved socket before stopping the actor.
 * Connecting sockets are still closed by the setup actor's abort handler.
 */
export function stopZookeeperManagerActor(actor: ZookeeperManagerActor) {
  closeZookeeperWebSocket(actor.getSnapshot().context.ws)
  actor.stop()
}
