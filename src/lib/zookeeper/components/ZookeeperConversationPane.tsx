import { useSignals } from '@preact/signals-react/runtime'
import modelManifest from '@root/local-modeling-model.json'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { authService } from '@src/lib/auth/registry/contract'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import { localMiniEnabled } from '@src/lib/localModeling/availability'
import type { MiniTurn } from '@src/lib/localModeling/history'
import {
  miniHistoryService,
  miniModelService,
} from '@src/lib/localModeling/registry/contract'
import { runLocalModelingRequest } from '@src/lib/localModeling/request'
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'

export const ZookeeperConversationPane = (props: {
  composer?: ZookeeperConversationProps['composer']
  controller: ZookeeperSessionController
  canMigrateKcl?: boolean
  selectionRanges: ModelingMachineContext['selectionRanges'] | null
  getCurrentCode?: () => string
  getCurrentFilePath?: () => string
  getCurrentModelingDocument?: () => ModelingDocument | undefined
  getCurrentEditorIdentity?: () => unknown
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
  const registry = useApp().registry
  const auth = registry.optional(authService)
  const accountId = auth?.isLoggedIn.value ? auth.user.value?.id : undefined
  const miniHistory = registry.optional(miniHistoryService)
  const localModel = registry.optional(miniModelService)
  const miniHistorySignal = useMemo(
    () => miniHistory?.forProject(controller.projectPath),
    [miniHistory, controller.projectPath]
  )
  const miniTurns = miniHistorySignal?.value ?? []
  useEffect(() => {
    void miniHistory?.load(controller.projectPath).catch(reportRejection)
  }, [miniHistory, controller.projectPath])
  const localPilotEnabled =
    !!localModel &&
    !!props.getCurrentCode &&
    !!props.getCurrentFilePath &&
    !props.composer?.home &&
    localMiniEnabled(isDesktop())
  const assistant =
    localPilotEnabled && assistantChoice.projectPath === controller.projectPath
      ? assistantChoice.assistant
      : 'zookeeper'
  const setAssistant = (choice: 'zookeeper' | 'mini') =>
    setAssistantChoice({
      projectPath: controller.projectPath,
      assistant: choice,
    })
  const actor = controller.actor
  const localModelingReadiness = localModel?.readiness.value ?? {
    status: 'idle' as const,
  }

  useEffect(() => {
    return () => localModelingRequest.current?.abort()
  }, [accountId, controller])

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
    if (assistant === 'zookeeper')
      return sendToZookeeper(prompt, mode, attachments)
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
    const request = new AbortController()
    const startedAt = performance.now()
    const historyGeneration = miniHistory?.generation()
    localModelingRequest.current = request
    setMiniBusy(true)
    return (async () => {
      const record = async (
        status: MiniTurn['status'],
        message: string,
        command?: string
      ) => {
        if (!miniHistory || historyGeneration === undefined) return false
        try {
          return (
            (await miniHistory.append(
              controller.projectPath,
              {
                id: crypto.randomUUID(),
                at: Date.now(),
                request: prompt,
                status,
                message,
                ...(command ? { command } : {}),
                durationMs: Math.min(
                  86_400_000,
                  Math.max(0, Math.round(performance.now() - startedAt))
                ),
                modelSha256: modelManifest.sha256,
              },
              historyGeneration
            )) === 'saved'
          )
        } catch {
          return false
        }
      }
      try {
        const result = await runLocalModelingRequest(
          localModel,
          prompt,
          {
            getCurrentCode,
            getCurrentFilePath,
            getSelection: () => latestSelection.current,
            getCurrentModelingDocument: props.getCurrentModelingDocument,
            getCurrentEditorIdentity: props.getCurrentEditorIdentity,
            getCurrentAccountId: () => {
              const currentAuth = registry.optional(authService)
              return currentAuth?.isLoggedIn.value
                ? currentAuth.user.value?.id
                : undefined
            },
            activateCurrentModelingCommands:
              props.activateCurrentModelingCommands,
          },
          request.signal
        )
        if (result.status === 'applied') {
          const command =
            result.receipt.command === 'parameter.edit'
              ? 'the named parameter'
              : result.receipt.command
          const saved = await record(
            'applied',
            `Applied ${command}. The model updated.`,
            result.receipt.command
          )
          toast.success(
            saved
              ? 'Mini updated the model.'
              : 'Mini updated the model, but could not save this turn locally.'
          )
          return true
        }
        if (request.signal.aborted) return false
        const saved = await record(result.status, result.reason)
        toast.error(
          saved ? result.reason : `${result.reason} This turn was not saved.`
        )
        return false
      } catch {
        if (!request.signal.aborted) {
          const saved = await record(
            'unavailable',
            'Mini could not complete this request. Try again.'
          )
          toast.error(
            saved
              ? 'Mini could not complete this request. Try again.'
              : 'Mini could not complete this request, and this turn was not saved.'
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
        assistant={assistant}
        onAssistantChange={setAssistant}
        miniBusy={miniBusy}
        miniTurns={miniTurns}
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
          if (localModelingRequest.current) localModelingRequest.current.abort()
          else controller.cancel()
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
          isClearingChat ||
          (assistant === 'zookeeper' &&
            (needsReconnect ||
              interruptedTurnAwaitingResume ||
              isResumingInterruptedTurn))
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
