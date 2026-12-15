import { useSignals } from '@preact/signals-react/runtime'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import {
  LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
  SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY,
} from '@src/lib/constants'
import { app } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import { localKclReadinessSignal } from '@src/lib/localKclReadiness'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { reportRejection } from '@src/lib/trap'
import { ZookeeperConversation } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperConversationWelcome } from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import {
  getMigrationOriginal,
  getRestorableMigrationOriginal,
} from '@src/lib/zookeeper/kclMigrationRestore'
import {
  type LocalModelingPanelState,
  routeZookeeperPrompt,
} from '@src/lib/zookeeper/localModelingRoute'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { MlCopilotModeId } from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  hasBeenInterruptedOnLast,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { ModelingMachineContext } from '@src/machines/modelingSharedTypes'
import { S } from '@src/machines/utils'
import { useSelector } from '@xstate/react'
import { useCallback, useEffect, useRef, useState } from 'react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: query-driven prompt initialization (useSearchParams).
import { useSearchParams } from 'react-router-dom'

function selectionKey(
  selection: ModelingMachineContext['selectionRanges'] | null
): string {
  return JSON.stringify({
    graph: (selection?.graphSelections ?? []).map((item) => ({
      target:
        item.engineEntityId ??
        item.entityRef ??
        item.artifact?.id ??
        item.codeRef?.range,
      patternIndex: item.patternIndex,
    })),
    other: selection?.otherSelections ?? [],
  })
}

export const ZookeeperConversationPane = (props: {
  controller: ZookeeperSessionController
  canMigrateKcl?: boolean
  selectionRanges: ModelingMachineContext['selectionRanges'] | null
  getCurrentCode: () => string
  getCurrentFilePath: () => string
  zookeeperMode: SettingsType['app']['zookeeperMode']
  userAvatarSrc?: string
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
}) => {
  useSignals()
  const [defaultPrompt, setDefaultPrompt] = useState('')
  const [restoreRequestId, setRestoreRequestId] = useState<string>()
  const [restoring, setRestoring] = useState(false)
  const [localModelingState, setLocalModelingState] =
    useState<LocalModelingPanelState>()
  const localModelingRequest = useRef<AbortController | null>(null)
  const latestSelection = useRef(props.selectionRanges)
  latestSelection.current = props.selectionRanges
  const [searchParams, setSearchParams] = useSearchParams()
  const controller = props.controller
  const actor = controller.actor
  const localPilotEnabled =
    (import.meta.env.MODE === 'development' && isDesktop()) ||
    import.meta.env.VERCEL_ENV === 'preview'
  const localKclReadiness = localKclReadinessSignal.value
  const hasLocalSelection =
    (props.selectionRanges?.graphSelections.length ?? 0) > 0 ||
    (props.selectionRanges?.otherSelections.length ?? 0) > 0

  useEffect(() => {
    setLocalModelingState(undefined)
    return () => localModelingRequest.current?.abort()
  }, [controller])

  function cancelLocalModeling() {
    localModelingRequest.current?.abort()
    setLocalModelingState(undefined)
  }

  function retryLocalModeling() {
    void import('@src/lib/localKclEdit')
      .then(({ preloadLocalKclModel }) => preloadLocalKclModel())
      .catch(reportRejection)
  }

  function processPrompt(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ) {
    const route = routeZookeeperPrompt(prompt, localPilotEnabled, {
      modelReady: localKclReadinessSignal.value.status === 'ready',
      hasSelection: hasLocalSelection,
      hasAttachments: attachments.length > 0,
    })
    localModelingRequest.current?.abort()
    if (route.route === 'zookeeper') {
      setLocalModelingState(undefined)
      controller.sendOrQueue(prompt, mode, attachments)
      return
    }

    if (attachments.length > 0) {
      setLocalModelingState({
        status: 'complete',
        request: route.prompt,
        result: {
          status: 'unsupported',
          reason:
            'Local modeling suggestions accept text only. Remove attachments and retry.',
        },
      })
      return
    }

    const codeAtRequest = props.getCurrentCode()
    const fileAtRequest = props.getCurrentFilePath()
    const selectionAtRequest = selectionKey(props.selectionRanges)
    const getContextChange = () => {
      if (props.getCurrentFilePath() !== fileAtRequest) return 'file' as const
      if (props.getCurrentCode() !== codeAtRequest) return 'code' as const
      if (selectionKey(latestSelection.current) !== selectionAtRequest)
        return 'selection' as const
      return undefined
    }
    const request = new AbortController()
    localModelingRequest.current = request
    setLocalModelingState({ status: 'loading', request: route.prompt })
    void (async () => {
      try {
        const { describeLocalKclSelection } = await import(
          '@src/lib/localKclSelectionContext'
        )
        if (request.signal.aborted) return
        const selection = await describeLocalKclSelection({
          selections: props.selectionRanges ?? {
            graphSelections: [],
            otherSelections: [],
          },
          kclManager: app.singletons.kclManager,
          engineCommandManager: app.engineCommandManager,
        })
        if (request.signal.aborted) return
        if (selection instanceof Error || selection === 'None') {
          if (route.fallbackToZookeeper && !getContextChange()) {
            setLocalModelingState(undefined)
            controller.sendOrQueue(prompt, mode, attachments)
            return
          }
          setLocalModelingState({
            status: 'complete',
            request: route.prompt,
            result: {
              status: 'unavailable',
              reason:
                selection instanceof Error
                  ? selection.message
                  : 'Select model geometry and try again.',
            },
          })
          return
        }
        const { suggestLocalKclEdit } = await import('@src/lib/localKclEdit')
        const result = await suggestLocalKclEdit(
          { code: codeAtRequest, selection, prompt: route.prompt },
          request.signal,
          (progress) => {
            if (!request.signal.aborted) {
              setLocalModelingState({
                status: 'loading',
                request: route.prompt,
                progress,
              })
            }
          }
        )
        if (
          !request.signal.aborted &&
          route.fallbackToZookeeper &&
          result.status === 'unsupported' &&
          !getContextChange()
        ) {
          setLocalModelingState(undefined)
          controller.sendOrQueue(prompt, mode, attachments)
          return
        }
        const application =
          result.status === 'generated' && !request.signal.aborted
            ? await import('@src/lib/localKclApply').then(
                ({ applyLocalKclAppend }) =>
                  applyLocalKclAppend(
                    result.append,
                    codeAtRequest,
                    request.signal,
                    getContextChange
                  )
              )
            : undefined
        if (!request.signal.aborted) {
          setLocalModelingState({
            status: 'complete',
            request: route.prompt,
            result,
            ...(application ? { application } : {}),
          })
        }
      } catch {
        if (!request.signal.aborted) {
          setLocalModelingState({
            status: 'complete',
            request: route.prompt,
            result: {
              status: 'unavailable',
              reason:
                'The local model could not run. Check the connection and retry.',
            },
          })
        }
      }
    })()
  }

  let conversation = useSelector(actor, (snapshot) => {
    return snapshot.context.conversation
  })
  const abruptlyClosed = useSelector(actor, (snapshot) => {
    return snapshot.context.abruptlyClosed
  })
  const setupFailed = useSelector(actor, (snapshot) => {
    return snapshot.context.setupFailed
  })
  const closeReason = useSelector(actor, (snapshot) => {
    return snapshot.context.closeReason
  })
  const accessDeniedCode = useSelector(actor, (snapshot) => {
    return snapshot.context.accessDeniedCode
  })
  const conversationId = useSelector(actor, (snapshot) => {
    return snapshot.context.conversationId
  })
  useEffect(() => {
    setRestoreRequestId(undefined)
  }, [controller, conversationId])
  const migrationOriginals = useSelector(
    actor,
    (snapshot) => snapshot.context.migrationOriginals
  )
  const isSettingUp = useSelector(actor, (snapshot) => {
    return snapshot.matches(ZookeeperManagerStates.Setup)
  })
  const isAwaitingConnection = useSelector(actor, (snapshot) => {
    return snapshot.matches(S.Await)
  })
  const isPromptRunning = useSelector(actor, (snapshot) => {
    return snapshot.context.awaitingResponse
  })
  const isSendingMigration = useSelector(
    actor,
    (snapshot) => snapshot.context.isSendingMigration
  )
  const interruptedTurnAwaitingResume = useSelector(
    actor,
    (snapshot) =>
      snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck) &&
      hasBeenInterruptedOnLast(snapshot.context.conversation?.exchanges ?? [])
  )
  const modeOptions = useSelector(actor, (snapshot) => {
    return snapshot.context.modeOptions
  })
  const attachmentsLoadedForCurrentPrompt = useSelector(
    actor,
    (snapshot) => snapshot.context.attachmentsLoadedForCurrentPrompt
  )
  const attachmentFetches = useSelector(actor, (snapshot) => {
    return snapshot.context.attachmentFetches
  })
  const replayNextCursor = useSelector(
    actor,
    (snapshot) => snapshot.context.replayNextCursor
  )
  const replayPageRequestId = useSelector(
    actor,
    (snapshot) => snapshot.context.replayPageRequestId
  )
  const replayPageError = useSelector(
    actor,
    (snapshot) => snapshot.context.replayPageError
  )
  const defaultMode = useSelector(actor, (snapshot) => {
    return snapshot.context.defaultMode
  })

  if (isAwaitingConnection && !abruptlyClosed) {
    conversation = undefined
  }

  const checkBillingWhenFocused = useRef(false)
  const checkBillingAccess = useCallback(() => {
    controller.checkBillingAccess()
  }, [controller])
  const onOpenBilling = useCallback(() => {
    checkBillingWhenFocused.current = true
  }, [])

  useEffect(() => {
    if (!setupFailed || accessDeniedCode === undefined) {
      checkBillingWhenFocused.current = false
      return
    }

    const checkAfterBilling = () => {
      if (
        !checkBillingWhenFocused.current ||
        (typeof document !== 'undefined' &&
          document.visibilityState === 'hidden')
      ) {
        return
      }

      checkBillingWhenFocused.current = false
      checkBillingAccess()
    }

    window.addEventListener('focus', checkAfterBilling)
    document.addEventListener('visibilitychange', checkAfterBilling)
    return () => {
      window.removeEventListener('focus', checkAfterBilling)
      document.removeEventListener('visibilitychange', checkAfterBilling)
    }
  }, [accessDeniedCode, checkBillingAccess, setupFailed])

  useEffect(() => {
    const promptParam =
      searchParams.get(SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY) ??
      searchParams.get(LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
    if (!promptParam) {
      return
    }

    setDefaultPrompt(promptParam)
    const nextSearchParams = new URLSearchParams(searchParams)
    nextSearchParams.delete(SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
    nextSearchParams.delete(LEGACY_SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY)
    setSearchParams(nextSearchParams, { replace: true })
  }, [searchParams, setSearchParams])

  const showManualConnect = controller.showManualConnect.value
  const isClearingChat = controller.isClearingChat.value
  const isResumingInterruptedTurn = controller.isResumingInterruptedTurn.value
  const needsReconnect = abruptlyClosed || showManualConnect
  const isLoadingAttachments =
    !attachmentsLoadedForCurrentPrompt && conversation !== undefined
  const initialMlCopilotMode =
    props.zookeeperMode.project ?? props.zookeeperMode.user ?? defaultMode
  const queue = controller.queue.value
  const hasPromptCompleted = !isPromptRunning && !interruptedTurnAwaitingResume
  const exchanges = conversation?.exchanges ?? []
  const lastExchange = exchanges.at(-1)
  const migrationPending =
    isSendingMigration ||
    queue.some((message) => message.migration !== undefined) ||
    ((isPromptRunning || hasBeenInterruptedOnLast(exchanges)) &&
      (lastExchange?.migrationRequestId !== undefined ||
        getMigrationOriginal(
          controller.projectPath,
          lastExchange,
          migrationOriginals
        ) !== undefined))
  const restorableOriginal =
    !migrationPending && hasPromptCompleted
      ? getRestorableMigrationOriginal(
          controller.projectPath,
          lastExchange,
          migrationOriginals
        )
      : undefined

  return (
    <>
      {restoreRequestId && (
        <DeleteConfirmationDialog
          title="Restore original files?"
          confirmButtonText="Restore files"
          confirmIcon="arrowRotateLeft"
          onDismiss={() => setRestoreRequestId(undefined)}
          onConfirm={() => {
            setRestoreRequestId(undefined)
            setRestoring(true)
            void controller
              .restoreMigration(restoreRequestId)
              .finally(() => setRestoring(false))
          }}
        >
          <p className="my-4">
            Replace the files saved before this migration, including any later
            edits to those files. Files added since then are kept.
          </p>
        </DeleteConfirmationDialog>
      )}
      <ZookeeperConversation
        isLoading={conversation === undefined}
        isLoadingAttachments={isLoadingAttachments}
        contexts={
          props.selectionRanges
            ? [{ type: 'selections', data: props.selectionRanges }]
            : []
        }
        conversation={conversation}
        canLoadOlderMessages={replayNextCursor !== undefined}
        isLoadingOlderMessages={replayPageRequestId !== undefined}
        olderMessagesError={replayPageError}
        onLoadOlderMessages={() =>
          actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
        }
        attachmentFetches={attachmentFetches}
        onFetchAttachment={(attachmentRef) => {
          actor.send({
            type: ZookeeperManagerTransitions.AttachmentFetch,
            attachmentRef,
          })
        }}
        welcomeMessage={<ZookeeperConversationWelcome />}
        onProcess={processPrompt}
        localPilotEnabled={localPilotEnabled}
        localKclReadiness={localKclReadiness}
        onRetryLocalModeling={retryLocalModeling}
        hasLocalSelection={hasLocalSelection}
        localModelingState={localModelingState}
        onCancelLocalModeling={cancelLocalModeling}
        onReconnect={() => {
          if (
            actor.getSnapshot().context.replayPageError &&
            !actor.getSnapshot().context.abruptlyClosed
          ) {
            actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
          }
          controller.reconnect()
        }}
        onNewChat={
          setupFailed && conversationId !== undefined
            ? () => {
                cancelLocalModeling()
                void controller.startConversation().catch(reportRejection)
              }
            : undefined
        }
        onCheckBilling={checkBillingAccess}
        onOpenBilling={onOpenBilling}
        connectionError={
          showManualConnect ? 'No internet connection.' : closeReason
        }
        connectionFailed={setupFailed}
        accessDeniedCode={accessDeniedCode}
        showManualConnect={showManualConnect}
        isClearingChat={isClearingChat}
        loadingMessage={
          isSettingUp
            ? 'Connecting to Zookeeper...'
            : needsReconnect
              ? 'Reconnecting...'
              : undefined
        }
        onCancel={() => controller.cancel()}
        onRestoreMigration={
          restorableOriginal
            ? () => setRestoreRequestId(restorableOriginal.requestId)
            : undefined
        }
        onMigrateKcl={
          props.canMigrateKcl && !migrationPending
            ? () => controller.migrateKcl()
            : undefined
        }
        disabled={
          restoring ||
          needsReconnect ||
          isClearingChat ||
          interruptedTurnAwaitingResume ||
          isResumingInterruptedTurn
        }
        needsReconnect={needsReconnect}
        hasPromptCompleted={hasPromptCompleted}
        isProcessing={isPromptRunning}
        interruptedTurnAwaitingResume={interruptedTurnAwaitingResume}
        isResumingInterruptedTurn={isResumingInterruptedTurn}
        onResumeInterruptedTurn={() => controller.resumeInterruptedTurn()}
        queue={[...queue]}
        onRemoveFromQueue={(id) => controller.removeQueued(id)}
        onSteer={(id) => controller.steer(id)}
        userAvatarSrc={props.userAvatarSrc}
        defaultPrompt={defaultPrompt}
        initialMlCopilotMode={initialMlCopilotMode}
        onMlCopilotModeChange={props.onMlCopilotModeChange}
        modeOptions={modeOptions}
        modeScopeKey={controller.projectPath}
      />
    </>
  )
}
