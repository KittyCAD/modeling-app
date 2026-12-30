import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { isDesktop } from '@src/lib/isDesktop'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'
import { routeZookeeperPrompt } from '@src/lib/localModeling/route'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { reportRejection } from '@src/lib/trap'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import {
  ZookeeperConversation,
  type ZookeeperConversationProps,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperConversationWelcome } from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import {
  getMigrationOriginal,
  getRestorableMigrationOriginal,
} from '@src/lib/zookeeper/kclMigrationRestore'
import {
  hasStartedConversation,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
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
import toast from 'react-hot-toast'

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
  composer?: ZookeeperConversationProps['composer']
  controller: ZookeeperSessionController
  canMigrateKcl?: boolean
  selectionRanges: ModelingMachineContext['selectionRanges'] | null
  getCurrentCode?: () => string
  getCurrentFilePath?: () => string
  getCurrentModelingDocument?: () => ModelingDocument | undefined
  activateCurrentModelingCommands?: () => void
  zookeeperMode: SettingsType['app']['zookeeperMode']
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
}) => {
  useSignals()
  const [defaultPrompt, setDefaultPrompt] = useState('')
  const [restoreRequestId, setRestoreRequestId] = useState<string>()
  const [restoring, setRestoring] = useState(false)
  const localModelingRequest = useRef<AbortController | null>(null)
  const latestSelection = useRef(props.selectionRanges)
  latestSelection.current = props.selectionRanges
  const launch = useLaunchRequest(promptLaunch)
  const controller = props.controller
  const actor = controller.actor
  const localPilotEnabled =
    !!props.getCurrentCode &&
    !!props.getCurrentFilePath &&
    !props.composer?.home &&
    (isDesktop() || import.meta.env.VERCEL_ENV === 'preview')
  const localModelingReadiness = localModelingReadinessSignal.value
  const hasLocalSelection =
    (props.selectionRanges?.graphSelections.length ?? 0) +
      (props.selectionRanges?.otherSelections.length ?? 0) >
    0

  useEffect(() => {
    return () => localModelingRequest.current?.abort()
  }, [controller])

  function retryLocalModeling() {
    void import('@src/lib/localModeling/command')
      .then(({ preloadLocalModelingCommand }) => preloadLocalModelingCommand())
      .catch(reportRejection)
  }

  function sendToZookeeper(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ): boolean {
    const first = !hasStartedConversation(controller)
    const accepted = controller.sendOrQueue(prompt, mode, attachments)
    if (accepted && first) props.composer?.onFirstPrompt?.()
    return accepted
  }

  function processPrompt(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ): boolean | Promise<boolean> {
    if (localModelingRequest.current) {
      toast.error(
        'Finish the current mini command before sending another request.'
      )
      return false
    }
    const route = routeZookeeperPrompt(prompt, localPilotEnabled, {
      modelReady: localModelingReadinessSignal.value.status === 'ready',
      hasAttachments: attachments.length > 0,
      hasSelection: hasLocalSelection,
    })
    if (route.route === 'zookeeper')
      return sendToZookeeper(prompt, mode, attachments)
    if (attachments.length > 0) {
      toast.error('Mini accepts text only. Remove attachments and retry.')
      return false
    }
    if (localModelingReadinessSignal.value.status !== 'ready') {
      toast.error('Mini is still preparing. Retry when Mini ready appears.')
      return false
    }
    if (actor.getSnapshot().context.awaitingResponse) {
      toast.error('Wait for the current Zookeeper request to finish.')
      return false
    }
    const getCurrentCode = props.getCurrentCode
    const getCurrentFilePath = props.getCurrentFilePath
    if (!getCurrentCode || !getCurrentFilePath || !getCurrentFilePath()) {
      toast.error('Open an editable model before using Mini.')
      return false
    }
    const codeAtRequest = getCurrentCode()
    const fileAtRequest = getCurrentFilePath()
    const parameterNames =
      props.getCurrentModelingDocument?.()?.getNumericParameterNames?.() ?? []
    const selectionAtRequest = selectionKey(props.selectionRanges)
    const getContextChange = () => {
      if (getCurrentFilePath() !== fileAtRequest) return 'file' as const
      if (getCurrentCode() !== codeAtRequest) return 'code' as const
      if (selectionKey(latestSelection.current) !== selectionAtRequest)
        return 'selection' as const
      return undefined
    }
    const request = new AbortController()
    localModelingRequest.current = request
    return (async () => {
      try {
        const { suggestLocalModelingCommand } = await import(
          '@src/lib/localModeling/command'
        )
        if (request.signal.aborted) return false
        const result = await suggestLocalModelingCommand(
          route.prompt,
          request.signal,
          undefined,
          parameterNames
        )
        if (request.signal.aborted) return false
        if (result.status === 'unsupported' && route.fallbackToZookeeper) {
          if (getContextChange()) {
            toast.error(
              'The model or selection changed. Send the request again.'
            )
            return false
          }
          return sendToZookeeper(prompt, mode, attachments)
        }
        if (result.status === 'suggested' && !getContextChange())
          props.activateCurrentModelingCommands?.()
        const application =
          result.status === 'suggested'
            ? await import('@src/lib/localModeling/apply').then(
                ({ applyLocalModelingSuggestion }) =>
                  applyLocalModelingSuggestion(
                    result.suggestion,
                    props.selectionRanges ?? {
                      graphSelections: [],
                      otherSelections: [],
                    },
                    request.signal,
                    getContextChange,
                    props.getCurrentModelingDocument
                  )
              )
            : undefined
        if (request.signal.aborted) return false
        if (result.status !== 'suggested') {
          toast.error(result.reason)
          return false
        }
        if (application?.status === 'submitted') return true
        if (application) toast.error(application.reason)
        return false
      } catch {
        if (!request.signal.aborted)
          toast.error(
            'The local model could not run. Check the connection and retry.'
          )
        return false
      } finally {
        if (localModelingRequest.current === request)
          localModelingRequest.current = null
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
    if (launch?.consume()) {
      setDefaultPrompt(launch.request.prompt)
    }
  }, [launch])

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
        composer={props.composer}
        draftKey={
          props.composer && !hasStartedConversation(controller)
            ? firstPromptKey(controller.projectPath)
            : conversationId
              ? conversationKey(controller.projectPath, conversationId)
              : undefined
        }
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
        localModelingReadiness={localModelingReadiness}
        onRetryLocalModeling={retryLocalModeling}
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
                localModelingRequest.current?.abort()
                if (props.composer?.onNewChat) props.composer.onNewChat()
                else void controller.startConversation().catch(reportRejection)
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
        onCancel={() => {
          localModelingRequest.current?.abort()
          controller.cancel()
        }}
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
        defaultPrompt={defaultPrompt}
        initialMlCopilotMode={initialMlCopilotMode}
        onMlCopilotModeChange={props.onMlCopilotModeChange}
        modeOptions={modeOptions}
        modeScopeKey={controller.projectPath}
      />
    </>
  )
}
