import { observeResize } from '@src/lib/observeResize'
import { promptSelection } from '@src/lib/kcl/registry/promptSelection'
import {
  inlineComposerService,
  type ComposerDestination,
} from '@src/lib/composer/registry/contract'
import { useFileDraft } from '@src/lib/composer/attachments'
import {
  ConversationMode,
  getSelectableModeOption,
  getFirstSelectableMode,
  getModeOption,
} from '@src/lib/zookeeper/components/ModeControl'
import { Suspense } from 'react'
import { ApplicationActivity } from '@src/lib/zookeeper/components/ApplicationActivity'
import type { AttachmentRef, MlCopilotAccessDeniedCode } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import { ConnectionRecovery } from '@src/components/ConnectionRecovery'
import { CustomIcon } from '@src/components/CustomIcon'
import { ExchangeCard } from '@src/components/ExchangeCard'
import Loading from '@src/components/Loading'
import { MakeathonAnnouncement } from '@src/components/MakeathonAnnouncement'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import { isImageMimetype } from '@src/lib/mimeTypes'
import { fileNameHasExtension, getEXTWithPeriod } from '@src/lib/paths'
import { isNonNullable } from '@src/lib/utils'
import { SimulationUpgrade } from '@src/lib/zookeeper/simulation/SimulationUpgrade'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import {
  animateNewTurn,
  animateShortThread,
  useConversationMotion,
} from '@src/lib/zookeeper/components/useConversationMotion'
import { ZookeeperPromptField } from '@src/lib/zookeeper/components/ZookeeperPromptField'
import styles from './ZookeeperConversation.module.css'
import {
  ZookeeperAnnouncements,
  ZookeeperGreeting,
} from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import homeStyles from './Composer.module.css'
import {
  type ComposerPrompt,
  useComposerPrompt,
  useDraftSnapshot,
} from '@src/lib/zookeeper/components/composerDraft'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import {
  homeSlideDuration,
  prepareHomeChatTransition,
  useHomeChatTransition,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { ZookeeperConnectionErrorBanner } from '@src/lib/zookeeper/components/ZookeeperConnectionErrorBanner'
import { ZookeeperNotice } from '@src/lib/zookeeper/components/ZookeeperNotice'
import type { QueuedMessage } from '@src/lib/zookeeper/registry/controller'
import {
  type Conversation,
  type Exchange,
  hasBeenInterruptedOnLast,
  type MlCopilotModeId,
  type MlCopilotModeOption,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ReactNode, RefObject } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const MAX_INLINE_PASTE_LENGTH = 5_000

export type { QueuedMessage }

export type ZoodleViewport = AreaCapture & { id: string; label: string }

export interface ZookeeperConversationProps {
  draftKey?: string
  composer?: {
    autoFocus: boolean
    onNewChat?: (event?: { currentTarget: HTMLButtonElement }) => void
    home?: boolean
    previewCapture?: AreaCapture
    zoodleViewports?: readonly ZoodleViewport[]
    onIntroSweepEnd?: () => void
    existingChat?: boolean
    onFirstPrompt?: () => void
    destination?: ComposerDestination
    homeMode?: MlCopilotModeId
  }
  isLoading: boolean
  conversation?: Conversation
  // Callers can provide a local component today, then swap to a remotely
  // authored source later without changing the conversation layout below.
  welcomeMessage?: ReactNode
  onProcess: (
    request: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[],
    selections?: Selections | null
  ) => unknown
  onCancel: () => void
  onMigrateKcl?: () => void
  onRestoreMigration?: () => void
  onReconnect: () => void
  onNewChat?: () => void
  onCheckBilling?: () => void
  onOpenBilling?: () => void
  interruptedTurnAwaitingResume?: boolean
  isResumingInterruptedTurn?: boolean
  onResumeInterruptedTurn?: () => void
  connectionError?: string
  accessDeniedCode?: MlCopilotAccessDeniedCode
  connectionFailed?: boolean
  showManualConnect?: boolean
  isClearingChat?: boolean
  loadingMessage?: string
  disabled?: boolean
  needsReconnect: boolean
  hasPromptCompleted: boolean
  showMakeathonAnnouncement?: boolean
  defaultPrompt?: string
  initialMlCopilotMode?: MlCopilotModeId // resolved from settings/server metadata
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
  isProcessing: boolean
  isLoadingAttachments?: boolean
  queue: QueuedMessage[]
  onRemoveFromQueue: (id: string) => void
  onSteer: (id: string) => void
  modeOptions?: MlCopilotModeOption[]
  modeScopeKey?: string
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
  canLoadOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  olderMessagesError?: string
  onLoadOlderMessages?: () => void
}

interface ZookeeperConversationInputProps {
  className: string
  composerBoxRef?: RefObject<HTMLDivElement | null>
  commandPending?: boolean
  prompt: ComposerPrompt
  composer?: ZookeeperConversationProps['composer']
  onProcess:
    | ZookeeperConversationProps['onProcess']
    | ((
        value: string,
        mode: MlCopilotModeId | undefined,
        files: File[],
        selections?: Selections | null
      ) => Promise<boolean>)
  onCancel: ZookeeperConversationProps['onCancel']
  onMigrateKcl?: ZookeeperConversationProps['onMigrateKcl']
  onRestoreMigration?: () => void
  hasPromptCompleted: ZookeeperConversationProps['hasPromptCompleted']
  disabled?: boolean
  defaultPrompt?: string
  hasAlreadySentPrompts: boolean
  initialMlCopilotMode?: MlCopilotModeId
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
  isProcessing: boolean
  modeOptions?: MlCopilotModeOption[]
  modeScopeKey?: string
}

function handlePaste(
  disabled: boolean | undefined,
  appendAttachments: ReturnType<typeof useFileDraft>['append']
) {
  return (e: React.ClipboardEvent) => {
    if (disabled) return

    const files = Array.from(e.clipboardData.files)
    if (files.length > 0) {
      e.preventDefault()
      // Clipboard image names can repeat across prompts.
      const pastedFiles = files.map((file) => {
        if (!isImageMimetype(file.type)) return file
        const extension = fileNameHasExtension(file.name)
          ? (getEXTWithPeriod(file.name) ?? '')
          : ''
        return new File([file], `image-${crypto.randomUUID()}${extension}`, {
          type: file.type,
          lastModified: file.lastModified,
        })
      })
      appendAttachments(pastedFiles)
      return
    }

    const text = e.clipboardData.getData('text/plain')
    if (text.length <= MAX_INLINE_PASTE_LENGTH) return

    e.preventDefault()
    // Attachment names persist across turns, so each paste needs a unique name.
    appendAttachments(
      [
        new File([text], `pasted-text-${crypto.randomUUID()}.txt`, {
          type: 'text/plain',
        }),
      ],
      { isPastedText: true }
    )
  }
}

export function ZookeeperConversationInput(
  props: ZookeeperConversationInputProps
) {
  const { Input } = useApp().registry.required(inlineComposerService)
  const { composer, prompt, modeOptions, onMlCopilotModeChange } = props
  const { draft, text, attachments } = useDraftSnapshot(prompt.draft)
  const files = useFileDraft({
    items: attachments,
    setItems: draft.setAttachments,
  })
  const [mode, setMode] = useState(props.initialMlCopilotMode)
  const userHasPickedMode = useRef(false)
  const lastModeScopeKey = useRef(props.modeScopeKey)
  const setValue = draft.setText
  const initializedPrompt = useRef<string>(undefined)
  useEffect(() => {
    if (
      props.defaultPrompt &&
      initializedPrompt.current !== props.defaultPrompt
    )
      setValue(props.defaultPrompt)
    initializedPrompt.current = props.defaultPrompt
  }, [props.defaultPrompt, setValue])

  // A user pick is local to the current project/chat scope. When that scope
  // changes, resume following the resolved setting/server default.
  useEffect(() => {
    if (lastModeScopeKey.current === props.modeScopeKey) return
    lastModeScopeKey.current = props.modeScopeKey
    userHasPickedMode.current = false
    setMode(props.initialMlCopilotMode)
  }, [props.modeScopeKey, props.initialMlCopilotMode])

  // Follow updates to the resolved initial mode (server defaultMode arriving)
  // until the user picks a mode themselves. After that,
  // preserve their choice across reconnects rather than clobbering it.
  useEffect(() => {
    if (userHasPickedMode.current) return
    setMode(props.initialMlCopilotMode)
  }, [props.initialMlCopilotMode])

  // Reconcile if the server's options change such that the current selection
  // is no longer offered — otherwise the dropdown would display one mode
  // while submission still sends another.

  useEffect(() => {
    if (!modeOptions || modeOptions.length === 0) return
    const selectedMode = getSelectableModeOption(mode, modeOptions)
    if (mode !== undefined && selectedMode === undefined) {
      const fallbackMode =
        getSelectableModeOption(props.initialMlCopilotMode, modeOptions) ??
        getFirstSelectableMode(modeOptions)
      userHasPickedMode.current = false
      setMode(fallbackMode?.id)
      onMlCopilotModeChange?.(fallbackMode?.id)
    }
  }, [modeOptions, mode, onMlCopilotModeChange, props.initialMlCopilotMode])

  return (
    <fieldset
      data-zookeeper-composer=""
      data-follow-up={
        props.hasAlreadySentPrompts || composer?.existingChat || undefined
      }
      className={styles.input + ' min-w-0 ' + props.className}
      disabled={props.commandPending}
    >
      {composer?.onNewChat && (
        <AreaMenu>
          <NewChatButton onClick={composer.onNewChat} />
        </AreaMenu>
      )}
      <ZookeeperPromptField
        ref={props.composerBoxRef}
        onIntroSweepEnd={composer?.onIntroSweepEnd}
        embedded
      >
        {props.onRestoreMigration && (
          <button
            type="button"
            disabled={props.disabled || !props.hasPromptCompleted}
            onClick={props.onRestoreMigration}
          >
            Restore original files
          </button>
        )}
        {props.onMigrateKcl && (
          <button
            type="button"
            disabled={props.disabled}
            onClick={props.onMigrateKcl}
          >
            Migrate to KCL 3
          </button>
        )}
        <ConversationMode.Provider
          value={{
            current: mode,
            modeOptions: modeOptions ?? [],
            onClick: (next) => {
              userHasPickedMode.current = true
              setMode(next)
              onMlCopilotModeChange?.(next)
            },
          }}
        >
          <Suspense fallback={null}>
            <Input
              surface="conversation"
              destination={composer?.destination}
              label={composer ? 'Ask Zookeeper' : 'Message Zookeeper'}
              testId="ml-ephant-conversation-input"
              sendId="ml-ephant-conversation-input-button"
              autoFocus={composer?.autoFocus}
              editorRef={prompt.editor}
              disabled={props.disabled || props.commandPending}
              placeholder={
                props.isProcessing
                  ? 'Queue a follow-up…'
                  : props.hasAlreadySentPrompts
                    ? 'Ask a follow-up…'
                    : 'Ask or type / for commands'
              }
              initialText={text}
              draftText={text}
              onDraftChange={draft.setText}
              fileDraft={files}
              onPasteCapture={handlePaste(props.disabled, files.append)}
              sendLabel={props.isProcessing ? 'Queue' : 'Send'}
              stop={
                props.isProcessing
                  ? {
                      run: props.onCancel,
                      testId: 'ml-ephant-conversation-cancel-button',
                    }
                  : undefined
              }
              onSubmit={async (message, attached) => {
                const result = await props.onProcess(
                  message,
                  getSelectableModeOption(mode, modeOptions)?.id,
                  attached?.files ?? [],
                  promptSelection(attached)
                )
                if (result === false) return false
                // Accepting a first prompt can mount a new conversation before
                // Composer finishes sending. Retire only the submitted draft.
                if (text && draft.text() === text) draft.setText('')
                if (attachments.length) files.clear()
                return true
              }}
            />
          </Suspense>
        </ConversationMode.Provider>
      </ZookeeperPromptField>
      {!composer?.home && (
        <div className="px-1 text-balance text-center text-[11px] leading-4 text-2">
          Zookeeper can make mistakes. Always verify information. We send
          selection context to help.
        </div>
      )}
    </fieldset>
  )
}
export const ZookeeperConversation = (props: ZookeeperConversationProps) => {
  const prompt = useComposerPrompt(props.draftKey)
  const refScroll = useRef<HTMLDivElement>(null)
  const shouldFollowActivityRef = useRef(true)
  const atBottom = useRef(true)
  const previousSpace = useRef(0)
  const { active, follow, stop } = useConversationMotion()
  const exchangesLength = props.conversation?.exchanges.length ?? 0
  const hasMessages = exchangesLength > 0
  const lastExchange = exchangesLength
    ? props.conversation?.exchanges[exchangesLength - 1]
    : undefined
  const isEndOfStream =
    hasMessages &&
    !hasBeenInterruptedOnLast(props.conversation?.exchanges ?? [])
  const lastResponse = lastExchange?.responses.at(-1)
  const failed = lastResponse && 'error' in lastResponse
  const lastResponseCount = lastExchange?.responses.length ?? 0
  const hasStructuredActivity =
    lastExchange?.responses.some(
      (response) => parseZookeeperActivity(response) !== undefined
    ) ?? false

  const previousScrollState = useRef({
    draftKey: props.draftKey,
    length: 0,
    queued: 0,
    loaded: false,
    isEndOfStream: false,
    lastResponseCount: 0,
    hasStructuredActivity: false,
  })
  const historyAnchor = useRef<
    | {
        element?: Element
        top: number
        distanceFromBottom: number
      }
    | undefined
  >(undefined)
  const exchangeKeys = useRef(new WeakMap<object, number>())
  const nextExchangeKey = useRef(0)

  useLayoutEffect(() => {
    stop()
    historyAnchor.current = undefined
    shouldFollowActivityRef.current = true
    atBottom.current = true
    const scroll = refScroll.current
    if (
      !scroll ||
      !hasMessages ||
      (previousScrollState.current.draftKey === props.draftKey &&
        previousScrollState.current.loaded)
    )
      return

    // Recent Chats can select a cached conversation before its Area is visible.
    const showLatest = () =>
      scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
    if (scroll.clientHeight || typeof ResizeObserver === 'undefined') {
      showLatest()
      return
    }
    const stopResize = observeResize([scroll], () => {
      if (!scroll.clientHeight) return
      stopResize()
      showLatest()
    })
    return stopResize
  }, [props.draftKey, hasMessages, stop])

  useLayoutEffect(() => {
    const scroll = refScroll.current
    if (!scroll || !hasMessages || typeof ResizeObserver === 'undefined') return

    const viewport = scroll.parentElement
    let previousWidth = scroll.clientWidth
    let previousHeight = scroll.clientHeight
    previousSpace.current =
      (viewport?.clientHeight ?? previousHeight) - previousHeight
    return observeResize(viewport ? [scroll, viewport] : [scroll], () => {
      const height = scroll.clientHeight
      const width = scroll.clientWidth
      const space = (viewport?.clientHeight ?? height) - height
      if (!historyAnchor.current) {
        // Rewrapping can change the scroll height before this observer runs.
        if (
          atBottom.current &&
          (width !== previousWidth || height < previousHeight)
        ) {
          stop()
          scroll.scrollTop = scroll.scrollHeight
        }
        animateShortThread(scroll, previousSpace.current - space)
      }
      previousWidth = width
      previousHeight = height
      previousSpace.current = space
    })
  }, [hasMessages, stop, props.draftKey])

  useLayoutEffect(() => {
    const previous = previousScrollState.current
    const switchedChat = previous.draftKey !== props.draftKey
    previousScrollState.current = {
      draftKey: props.draftKey,
      length: exchangesLength,
      queued: props.queue.length,
      loaded: !props.isLoading,
      isEndOfStream,
      lastResponseCount,
      hasStructuredActivity,
    }
    const scroll = refScroll.current
    if (!scroll || exchangesLength === 0) {
      stop()
      historyAnchor.current = undefined
      return
    }
    if (switchedChat || (!previous.length && !previous.loaded)) return
    const anchor = historyAnchor.current
    if (anchor) {
      if (props.isLoadingOlderMessages) return
      if (anchor.element?.isConnected) {
        scroll.scrollTop +=
          anchor.element.getBoundingClientRect().top - anchor.top
      } else {
        scroll.scrollTop = scroll.scrollHeight - anchor.distanceFromBottom
      }
      historyAnchor.current = undefined
      return
    }
    if (
      exchangesLength !== previous.length ||
      (isEndOfStream && !previous.isEndOfStream)
    ) {
      if (exchangesLength !== previous.length) {
        shouldFollowActivityRef.current = true
        atBottom.current = true
      }
      const newTurn =
        previous.loaded &&
        exchangesLength === previous.length + 1 &&
        props.isProcessing &&
        lastExchange?.request?.type === 'user'
      if (failed && !atBottom.current) return
      if (newTurn) animateNewTurn(scroll, previous.length === 0)
      if (newTurn || exchangesLength === previous.length) {
        follow(scroll)
      } else {
        stop()
        scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
      }
    } else if (props.queue.length > previous.queued) {
      atBottom.current = true
      follow(scroll)
    } else if (
      hasStructuredActivity &&
      !isEndOfStream &&
      shouldFollowActivityRef.current &&
      (lastResponseCount !== previous.lastResponseCount ||
        hasStructuredActivity !== previous.hasStructuredActivity ||
        isEndOfStream !== previous.isEndOfStream)
    ) {
      follow(scroll)
    }
  }, [
    exchangesLength,
    isEndOfStream,
    lastResponseCount,
    hasStructuredActivity,
    props.draftKey,
    props.conversation,
    props.isLoading,
    props.isProcessing,
    props.queue.length,
    lastExchange?.request,
    failed,
    follow,
    stop,
    props.isLoadingOlderMessages,
  ])

  const loadOlderMessages = () => {
    stop()
    const scroll = refScroll.current
    if (scroll) {
      const top = scroll.getBoundingClientRect().top
      const element = Array.from(
        scroll.querySelectorAll('[data-zookeeper-exchange]')
      ).find((element) => element.getBoundingClientRect().bottom > top)
      historyAnchor.current = {
        element,
        top: element?.getBoundingClientRect().top ?? top,
        distanceFromBottom: scroll.scrollHeight - scroll.scrollTop,
      }
    }
    props.onLoadOlderMessages?.()
  }

  const onBeforeActivityToggle = () => {
    const scroll = refScroll.current
    if (
      !scroll ||
      historyAnchor.current ||
      scroll.scrollHeight - scroll.scrollTop > scroll.clientHeight + 1
    )
      return

    stop()
    return () => {
      scroll.scrollTop = scroll.scrollHeight
      previousSpace.current =
        (scroll.parentElement?.clientHeight ?? scroll.clientHeight) -
        scroll.clientHeight
    }
  }

  const exchangeCards = props.conversation?.exchanges.flatMap(
    (exchange: Exchange, exchangeIndex: number, list) => {
      const isLastResponse = exchangeIndex === list.length - 1
      const identity = exchange.request ?? exchange.responses[0] ?? exchange
      let key = exchangeKeys.current.get(identity)
      if (key === undefined) {
        key = nextExchangeKey.current++
        exchangeKeys.current.set(identity, key)
      }
      return (
        <div
          key={key}
          data-zookeeper-exchange
          data-last-exchange={isLastResponse || undefined}
          className={styles.exchange}
        >
          <ExchangeCard
            {...exchange}
            onBeforeActivityToggle={onBeforeActivityToggle}
            isLastResponse={isLastResponse}
            replyActions={
              isLastResponse &&
              lastResponse &&
              'end_of_stream' in lastResponse && (
                <SimulationUpgrade responses={exchange.responses} />
              )
            }
            attachmentFetches={props.attachmentFetches}
            onFetchAttachment={props.onFetchAttachment}
          />
          {exchange.request?.type === 'user' &&
            exchange.request.correlation_id && (
              <ApplicationActivity
                requestId={exchange.request.correlation_id}
                follow={
                  isLastResponse
                    ? {
                        scroll: refScroll,
                        enabled: shouldFollowActivityRef,
                        follow,
                      }
                    : undefined
                }
              />
            )}
        </div>
      )
    }
  )
  const floating = props.composer?.autoFocus
  const home = props.composer?.home
  const emptyHome =
    home &&
    !props.composer?.existingChat &&
    !hasMessages &&
    !props.queue.length &&
    !props.isProcessing &&
    !props.isLoading &&
    !props.isLoadingAttachments &&
    !props.needsReconnect &&
    !props.showManualConnect
  const promptOnly =
    emptyHome ||
    (floating &&
      !hasMessages &&
      !props.isLoading &&
      !props.isProcessing &&
      !props.queue.length &&
      !props.isLoadingAttachments &&
      !props.needsReconnect &&
      !props.showManualConnect &&
      !props.canLoadOlderMessages)
  const shouldShowWelcomeMessage =
    !home && !floating && !hasMessages && isNonNullable(props.welcomeMessage)

  const { registry } = useApp()
  const scene =
    props.composer && !floating
      ? emptyHome || shouldShowWelcomeMessage
        ? 'welcome'
        : 'chat'
      : undefined
  const heading = useRef<HTMLHeadingElement>(null)
  const column = useHomeChatTransition(scene)
  // The controller briefly queues the first prompt while it connects. Keep
  // the queue controls available if setup stalls, or a follow-up is queued.
  const firstQueued =
    home &&
    !hasMessages &&
    props.queue.length === 1 &&
    !props.needsReconnect &&
    !props.showManualConnect &&
    !props.isLoadingAttachments
      ? props.queue[0].id
      : undefined
  const [waitingFor, setWaitingFor] = useState<string>()
  useEffect(() => {
    if (!firstQueued) return
    const timer = setTimeout(
      () => setWaitingFor(firstQueued),
      homeSlideDuration
    )
    return () => clearTimeout(timer)
  }, [firstQueued])
  const starting = firstQueued !== undefined && firstQueued !== waitingFor

  return (
    <div
      className={`relative min-h-0 min-w-0 ${floating && !promptOnly ? 'h-[min(30rem,65vh)]' : ''} ${floating && promptOnly ? '' : 'flex-1'}`}
    >
      <div
        className={
          floating && promptOnly
            ? undefined
            : `${styles.pane} absolute inset-0 bg-default text-default`
        }
      >
        <div
          ref={column}
          data-zookeeper-home={home ? scene : undefined}
          className={
            emptyHome ? homeStyles.area : 'flex h-full flex-col overflow-y-auto'
          }
        >
          <div
            data-zookeeper-thread=""
            className={
              promptOnly
                ? 'hidden'
                : `relative flex min-h-9 flex-1 flex-col overflow-hidden ${hasMessages ? 'justify-end' : 'justify-center'}`
            }
          >
            <div
              className={`${styles.scroll} min-h-0 overflow-auto ${props.showManualConnect ? 'h-full' : ''}`}
              ref={refScroll}
              data-testid="zookeeper-conversation-scroll"
              onWheel={stop}
              onTouchStart={stop}
              onPointerDown={stop}
              onScroll={(event) => {
                const element = event.currentTarget
                if (
                  active.current &&
                  Math.abs(element.scrollTop - active.current.top) <= 1
                )
                  return
                stop()
                const distance =
                  element.scrollHeight -
                  element.scrollTop -
                  element.clientHeight
                atBottom.current = distance <= 1
                shouldFollowActivityRef.current = distance < 64
              }}
            >
              {props.showManualConnect ? (
                <ConnectionRecovery
                  className="h-full min-h-[12rem] w-full"
                  title={props.connectionError ?? 'No internet connection.'}
                  description="Check your network connection, then click below to try again."
                  onReconnect={props.onReconnect}
                  reconnectDisabled={props.isClearingChat}
                />
              ) : props.needsReconnect && props.connectionFailed ? (
                <ZookeeperConnectionErrorBanner
                  connectionError={props.connectionError}
                  accessDeniedCode={props.accessDeniedCode}
                  isClearingChat={props.isClearingChat}
                  onReconnect={props.onReconnect}
                  onNewChat={props.onNewChat}
                  onCheckBilling={props.onCheckBilling}
                  onOpenBilling={props.onOpenBilling}
                />
              ) : starting ? null : props.isLoading === false ? (
                <>
                  {shouldShowWelcomeMessage && (
                    <div data-testid="ml-ephant-conversation-welcome-section">
                      {props.welcomeMessage}
                    </div>
                  )}
                  {(props.canLoadOlderMessages || props.olderMessagesError) && (
                    <div className="m-3 flex flex-col items-center gap-2">
                      {props.olderMessagesError && (
                        <p role="alert" className="text-sm text-2">
                          {props.olderMessagesError}
                        </p>
                      )}
                      {!props.canLoadOlderMessages &&
                        props.olderMessagesError && (
                          <ActionButton
                            Element="button"
                            variant="secondary"
                            size="sm"
                            type="button"
                            onClick={props.onReconnect}
                            disabled={props.isClearingChat}
                          >
                            Reconnect
                          </ActionButton>
                        )}
                      {props.canLoadOlderMessages && (
                        <ActionButton
                          Element="button"
                          variant="secondary"
                          size="sm"
                          type="button"
                          tabIndex={-1}
                          onClick={loadOlderMessages}
                          disabled={
                            props.isLoadingOlderMessages ||
                            props.needsReconnect ||
                            props.isClearingChat
                          }
                        >
                          {props.isLoadingOlderMessages
                            ? 'Loading older messages...'
                            : 'Load older messages'}
                        </ActionButton>
                      )}
                    </div>
                  )}
                  {hasMessages ? (
                    <>
                      {exchangeCards}
                      {lastExchange &&
                      !isEndOfStream &&
                      props.interruptedTurnAwaitingResume ? (
                        <ZookeeperNotice
                          role="status"
                          title={
                            props.isResumingInterruptedTurn
                              ? 'Resuming your request...'
                              : 'This request was interrupted before it finished.'
                          }
                          description={
                            props.isResumingInterruptedTurn
                              ? undefined
                              : "Review the current project, then resume when you're ready."
                          }
                        >
                          {!props.isResumingInterruptedTurn && (
                            <ActionButton
                              Element="button"
                              variant="zookeeper"
                              size="sm"
                              type="button"
                              aria-label="Resume interrupted request"
                              className="w-fit"
                              iconStart={{ icon: 'arrowRight' }}
                              onClick={props.onResumeInterruptedTurn}
                              tabIndex={0}
                            >
                              Resume interrupted request
                            </ActionButton>
                          )}
                        </ZookeeperNotice>
                      ) : null}
                    </>
                  ) : null}
                </>
              ) : (
                <div className="text-center p-4">
                  <Loading isDummy={true} className="!text-chat">
                    {props.loadingMessage && (
                      <span className="text-chalkboard-100 dark:text-chalkboard-10">
                        {props.loadingMessage}
                      </span>
                    )}
                  </Loading>
                </div>
              )}
              {props.isLoadingAttachments && (
                <p role="status" className="px-4 py-2 text-xs text-2">
                  Progressively loading attachments into context...
                </p>
              )}
              {!starting && props.queue.length > 0 && (
                <div
                  className={`${styles.queue} flex flex-col gap-1 bg-default py-1`}
                >
                  <span className="text-xs text-3">Queued</span>
                  {props.queue.map((msg, index) => (
                    <div
                      key={msg.id}
                      className="flex flex-wrap items-center gap-x-1 rounded-md bg-2 py-1 pl-2 pr-1 text-xs"
                    >
                      <span
                        className="min-w-0 flex-[1_1_8rem] truncate"
                        title={msg.text}
                      >
                        <span className="mr-1 text-2">{index + 1}.</span>
                        {msg.text}
                      </span>
                      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                        {msg.attachments.length > 0 && (
                          <span className="text-2 shrink-0 flex items-center gap-0.5">
                            <CustomIcon name="paperclip" className="w-3 h-3" />
                            {msg.attachments.length}
                          </span>
                        )}
                        {getModeOption(msg.mode, props.modeOptions) ? (
                          <span className="truncate text-2">
                            {getModeOption(msg.mode, props.modeOptions)?.label}
                          </span>
                        ) : null}
                        <ActionButton
                          Element="button"
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => props.onSteer(msg.id)}
                          className="shrink-0"
                          aria-label={`Send queued message ${index + 1} now`}
                        >
                          <CustomIcon name="arrowShortUp" className="w-4 h-4" />
                          Steer
                          <Tooltip position="top" hoverOnly={true}>
                            <span>Interrupt and send this prompt</span>
                          </Tooltip>
                        </ActionButton>
                        <ActionButton
                          Element="button"
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => props.onRemoveFromQueue(msg.id)}
                          iconOnly
                          aria-label={`Remove queued message ${index + 1}`}
                        >
                          <CustomIcon name="close" className="w-4 h-4" />
                        </ActionButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div
            data-zookeeper-column=""
            className={
              emptyHome
                ? homeStyles.conversation
                : 'mx-auto flex w-full max-w-3xl shrink-0 flex-col'
            }
          >
            {emptyHome && (
              <div className={homeStyles.welcomeScroll}>
                <div className={homeStyles.greeting}>
                  <ZookeeperGreeting home heading={heading} />
                </div>
                <div className={homeStyles.welcome}>
                  <ZookeeperAnnouncements home heading={heading} />
                </div>
              </div>
            )}
            <ZookeeperConversationInput
              className={emptyHome ? homeStyles.input : styles.composer}
              key={props.draftKey}
              prompt={prompt}
              composer={props.composer}
              disabled={props.disabled || props.isLoading}
              hasPromptCompleted={props.hasPromptCompleted}
              onProcess={(...args) => {
                if (scene === 'welcome' && column.current)
                  prepareHomeChatTransition(
                    home ? registry : column.current,
                    'chat'
                  )
                return props.onProcess(...args)
              }}
              initialMlCopilotMode={
                props.composer?.homeMode ?? props.initialMlCopilotMode
              }
              onMlCopilotModeChange={props.onMlCopilotModeChange}
              onCancel={props.onCancel}
              onMigrateKcl={props.onMigrateKcl}
              onRestoreMigration={props.onRestoreMigration}
              defaultPrompt={props.defaultPrompt}
              hasAlreadySentPrompts={hasMessages}
              isProcessing={props.isProcessing}
              modeOptions={props.modeOptions}
              modeScopeKey={props.modeScopeKey}
            />
          </div>
        </div>
        {props.showMakeathonAnnouncement ? (
          <MakeathonAnnouncement
            presentation="dialog"
            className="w-[min(28rem,100%)]"
          />
        ) : null}
      </div>
    </div>
  )
}
