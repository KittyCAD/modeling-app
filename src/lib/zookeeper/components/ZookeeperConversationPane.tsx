import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import toast from 'react-hot-toast'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { reportRejection } from '@src/lib/trap'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import { useApp } from '@src/lib/boot'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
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
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
export const ZookeeperConversationPane = (props: {
  composer?: ZookeeperConversationProps['composer']
  controller: ZookeeperSessionController
  canMigrateKcl?: boolean
  selectionRanges: ModelingMachineContext['selectionRanges'] | null
  zookeeperMode: SettingsType['app']['zookeeperMode']
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
}) => {
  useSignals()
  const [defaultPrompt, setDefaultPrompt] = useState('')
  const [restoreRequestId, setRestoreRequestId] = useState<string>()
  const [restoring, setRestoring] = useState(false)
  const launch = useLaunchRequest(promptLaunch)
  const controller = props.controller
  const actor = controller.actor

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
  // The selected chat owns typed text even before its socket finishes setup.
  const draftConversationId =
    controller.currentConversationId.value ?? conversationId
  const drafts = useApp().registry.optional(composerDraftService)?.current.value
  const firstKey = firstPromptKey(controller.projectPath)
  const chatKey = draftConversationId
    ? conversationKey(controller.projectPath, draftConversationId)
    : undefined
  const draftKey =
    props.composer && (!chatKey || !hasStartedConversation(controller))
      ? firstKey
      : chatKey
  // Canceling the first send returns to the project draft. Carry anything
  // typed while the attachment was encoding back to that composer too.
  const restoreFollowUp = () => {
    if (
      props.composer &&
      chatKey &&
      !conversation?.exchanges.length &&
      !hasStartedConversation(controller)
    )
      drafts?.moveFollowUp(chatKey, firstKey)
  }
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
    // The prompt has already left the queue while its files are encoding.
    // Keep Cancel available until the request reaches the socket.
    return (
      snapshot.context.awaitingResponse ||
      snapshot.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]:
            ZookeeperManagerTransitions.MessageSend,
        },
      })
    )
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
  const lookupFailed = controller.conversationLookupFailed.value
  const needsReconnect = abruptlyClosed || showManualConnect || lookupFailed
  const isLoadingAttachments =
    !attachmentsLoadedForCurrentPrompt && conversation !== undefined
  const initialMlCopilotMode =
    props.zookeeperMode.project ?? props.zookeeperMode.user ?? defaultMode
  const queue = controller.queue.value
  // While the first prompt waits for a socket the composer is editable.
  // Only that queued send can hand its follow-up to the newly assigned ID.
  const queuedWithoutId = !!props.composer && !chatKey && queue.length > 0
  const unassigned = useRef<{
    controller: ZookeeperSessionController
    drafts: typeof drafts
  } | null>(null)
  useLayoutEffect(() => {
    const previous = unassigned.current
    unassigned.current = queuedWithoutId ? { controller, drafts } : null
    if (
      previous?.controller === controller &&
      previous.drafts === drafts &&
      chatKey &&
      draftKey === chatKey &&
      !isClearingChat
    )
      drafts?.moveFollowUp(firstKey, chatKey)
  }, [
    controller,
    drafts,
    queuedWithoutId,
    firstKey,
    chatKey,
    draftKey,
    isClearingChat,
  ])
  const hasPromptCompleted = !isPromptRunning && !interruptedTurnAwaitingResume
  const exchanges = conversation?.exchanges ?? []
  const lastExchange = exchanges.at(-1)
  const missingPrompt =
    interruptedTurnAwaitingResume && !lastExchange?.request && !replayNextCursor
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
        draftKey={draftKey}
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
        olderMessagesError={
          replayPageError ??
          (missingPrompt
            ? 'Unable to load the interrupted request. Please reconnect.'
            : undefined)
        }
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
        onProcess={(prompt, mode, attachments) => {
          // A saved chat can reopen after its file was deleted. Never queue
          // its follow-up against whichever file the user opens next.
          if (controller.activeFilePath && !controller.activeFilePath()) {
            toast.error('Open a file in this project before sending.', {
              id: 'zookeeper-file-required',
            })
            return false
          }
          const first = !hasStartedConversation(controller)
          const accepted = controller.sendOrQueue(prompt, mode, attachments)
          if (accepted && first) props.composer?.onFirstPrompt?.()
          return accepted
        }}
        onReconnect={() => {
          if (
            (actor.getSnapshot().context.replayPageError || missingPrompt) &&
            !actor.getSnapshot().context.abruptlyClosed
          ) {
            actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
          }
          controller.reconnect()
        }}
        onNewChat={
          setupFailed && conversationId !== undefined
            ? (props.composer?.onNewChat ??
              (() =>
                void controller.startConversation().catch(reportRejection)))
            : undefined
        }
        onCheckBilling={checkBillingAccess}
        onOpenBilling={onOpenBilling}
        connectionError={
          showManualConnect
            ? 'No internet connection.'
            : lookupFailed
              ? "Zookeeper couldn't check access to this conversation."
              : closeReason
        }
        connectionFailed={setupFailed || lookupFailed}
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
          controller.cancel()
          restoreFollowUp()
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
        isProcessing={isPromptRunning || !!controller.savingResults?.value}
        interruptedTurnAwaitingResume={interruptedTurnAwaitingResume}
        isResumingInterruptedTurn={isResumingInterruptedTurn}
        onResumeInterruptedTurn={() => controller.resumeInterruptedTurn()}
        queue={[...queue]}
        onRemoveFromQueue={(id) => {
          controller.removeQueued(id)
          restoreFollowUp()
        }}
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
