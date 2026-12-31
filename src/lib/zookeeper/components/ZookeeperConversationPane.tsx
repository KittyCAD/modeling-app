import { useSignals } from '@preact/signals-react/runtime'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import { miniModelService } from '@src/lib/localModeling/registry/contract'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { reportRejection } from '@src/lib/trap'
import {
  ZookeeperConversation,
  type ZookeeperConversationProps,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperConversationWelcome } from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import {
  getMigrationOriginal,
  getRestorableMigrationOriginal,
} from '@src/lib/zookeeper/kclMigrationRestore'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import {
  hasStartedConversation,
  type ZookeeperSessionController,
} from '@src/lib/zookeeper/registry/controller'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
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
  activateCurrentModelingCommands?: () => void
  zookeeperMode: SettingsType['app']['zookeeperMode']
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
}) => {
  useSignals()
  const [defaultPrompt, setDefaultPrompt] = useState('')
  const [restoreRequestId, setRestoreRequestId] = useState<string>()
  const [restoring, setRestoring] = useState(false)
  const [assistantChoice, setAssistantChoice] = useState<{
    projectPath: string
    assistant: 'zookeeper' | 'mini'
  }>({ projectPath: props.controller.projectPath, assistant: 'zookeeper' })
  const [miniBusy, setMiniBusy] = useState(false)
  const localModelingRequest = useRef<AbortController | null>(null)
  const latestSelection = useRef(props.selectionRanges)
  latestSelection.current = props.selectionRanges
  const launch = useLaunchRequest(promptLaunch)
  const controller = props.controller
  const localModel = useApp().registry.optional(miniModelService)
  const assistant =
    assistantChoice.projectPath === controller.projectPath
      ? assistantChoice.assistant
      : 'zookeeper'
  const setAssistant = (choice: 'zookeeper' | 'mini') =>
    setAssistantChoice({
      projectPath: controller.projectPath,
      assistant: choice,
    })
  const actor = controller.actor
  const localPilotEnabled =
    !!props.getCurrentCode &&
    !!props.getCurrentFilePath &&
    !props.composer?.home &&
    !!localModel &&
    (isDesktop() ||
      import.meta.env.VERCEL_ENV === 'preview' ||
      (import.meta.env.VERCEL_ENV === 'production' &&
        !!import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH))
  const localModelingReadiness = localModel?.readiness.value ?? {
    status: 'idle',
  }

  useEffect(() => {
    return () => localModelingRequest.current?.abort()
  }, [])

  function retryLocalModeling() {
    void localModel?.preload().catch(reportRejection)
  }

  function sendToZookeeper(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ): boolean {
    const first = !hasStartedConversation(controller)
    const accepted = controller.sendOrQueue(prompt, mode, attachments)
    if (accepted && first) {
      props.composer?.onFirstPrompt?.()
    }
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
    if (assistant === 'zookeeper') {
      return sendToZookeeper(prompt, mode, attachments)
    }
    if (!localPilotEnabled) {
      toast.error('Mini is unavailable in this modeling view.')
      return false
    }
    if (attachments.length > 0) {
      toast.error('Mini accepts text only. Remove attachments and retry.')
      return false
    }
    if (!localModel || localModel.readiness.value.status !== 'ready') {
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
    const selectionAtRequest = selectionKey(props.selectionRanges)
    const getContextChange = () => {
      if (getCurrentFilePath() !== fileAtRequest) {
        return 'file' as const
      }
      if (getCurrentCode() !== codeAtRequest) {
        return 'code' as const
      }
      if (selectionKey(latestSelection.current) !== selectionAtRequest) {
        return 'selection' as const
      }
      return undefined
    }
    const request = new AbortController()
    localModelingRequest.current = request
    setMiniBusy(true)
    return (async () => {
      try {
        const { suggestLocalModelingCommand } = await import(
          '@src/lib/localModeling/command'
        )
        if (request.signal.aborted) {
          return false
        }
        const result = await suggestLocalModelingCommand(
          localModel,
          prompt,
          request.signal
        )
        if (request.signal.aborted) {
          return false
        }
        if (result.status === 'suggested' && !getContextChange()) {
          props.activateCurrentModelingCommands?.()
        }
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
                    getContextChange
                  )
              )
            : undefined
        if (request.signal.aborted) {
          return false
        }
        if (result.status !== 'suggested') {
          toast.error(result.reason)
          return false
        }
        if (application?.status === 'submitted') {
          return true
        }
        if (application) {
          toast.error(application.reason)
        }
        return false
      } catch {
        if (!request.signal.aborted) {
          toast.error(
            'The local model could not run. Check the connection and retry.'
          )
        }
        return false
      } finally {
        if (localModelingRequest.current === request) {
          localModelingRequest.current = null
          setMiniBusy(false)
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
  }, [])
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
        assistant={assistant}
        onAssistantChange={setAssistant}
        miniBusy={miniBusy}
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
                if (props.composer?.onNewChat) {
                  props.composer.onNewChat()
                } else {
                  void controller.startConversation().catch(reportRejection)
                }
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
          if (localModelingRequest.current) {
            localModelingRequest.current.abort()
          } else {
            controller.cancel()
          }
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
