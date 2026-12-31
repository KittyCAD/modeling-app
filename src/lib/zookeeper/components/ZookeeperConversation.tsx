import { observeResize } from '@src/lib/observeResize'
import { ApplicationActivity } from '@src/lib/zookeeper/components/ApplicationActivity'
import { createContext, useContext } from 'react'
import type { ModelingEditor } from '@src/lib/kcl/modeling/document'
import { autoUpdate } from '@floating-ui/dom'
import { Dialog, Popover } from '@headlessui/react'
import type { AttachmentRef, MlCopilotAccessDeniedCode } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import { ConnectionRecovery } from '@src/components/ConnectionRecovery'
import { CustomIcon } from '@src/components/CustomIcon'
import { ExchangeCard } from '@src/components/ExchangeCard'
import { isExternalFileDrag } from '@src/components/Explorer/utils'
import Loading from '@src/components/Loading'
import { MakeathonAnnouncement } from '@src/components/MakeathonAnnouncement'
import Tooltip from '@src/components/Tooltip'
import {
  type CaptureZoodleImage,
  ViewportAnnotationOverlay,
} from '@src/components/ViewportAnnotationOverlay'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp, useSingletons } from '@src/lib/boot'
import { isImageMimetype } from '@src/lib/mimeTypes'
import type { MiniTurn } from '@src/lib/localModeling/history'
import { MiniTurnCard } from '@src/lib/localModeling/MiniTurnCard'
import type { LocalModelingReadiness } from '@src/lib/localModeling/readiness'
import { fileNameHasExtension, getEXTWithPeriod } from '@src/lib/paths'
import { dataUrlToFile } from '@src/lib/screenshot'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { err, reportRejection, trap } from '@src/lib/trap'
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
  ComposerCompletions,
  useComposerCompletions,
} from '@src/lib/zookeeper/components/ComposerCompletions'
import {
  ComposerDictation,
  finishDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'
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
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
import { ZookeeperConnectionErrorBanner } from '@src/lib/zookeeper/components/ZookeeperConnectionErrorBanner'
import { ZookeeperNotice } from '@src/lib/zookeeper/components/ZookeeperNotice'
import { submitPromptOnEnter } from '@src/lib/zookeeper/components/promptKeyboard'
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
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import { activateZoodleRuntimeExtension } from '@src/lib/zoodle/registry/runtime'
import { createZoodleService } from '@src/lib/zoodle/tools'
import type { AreaCapture } from '@src/lib/workspaces/AreaCaptureContext'
import type { ChangeEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useCommandPanel } from '@src/lib/commandBar/useCommandPanel'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

const MAX_INLINE_PASTE_LENGTH = 5_000

export const SHOW_ZOOKEEPER_REASONING_MODE_DROPDOWN = true
export type { QueuedMessage }

export type ZoodleViewport = AreaCapture & { id: string; label: string }

export interface ZookeeperConversationProps {
  draftKey?: string
  composer?: {
    autoFocus: boolean
    onCommand?: () => void
    onNewChat?: (event?: { currentTarget: HTMLButtonElement }) => void
    home?: boolean
    previewCapture?: AreaCapture
    zoodleViewports?: readonly ZoodleViewport[]
    onIntroSweepEnd?: () => void
    existingChat?: boolean
    onFirstPrompt?: () => void
    projectPicker?: ReactNode
    homeMode?: MlCopilotModeId
  }
  isLoading: boolean
  conversation?: Conversation
  contexts: ZookeeperManagerPromptContext[]
  // Callers can provide a local component today, then swap to a remotely
  // authored source later without changing the conversation layout below.
  welcomeMessage?: ReactNode
  onProcess: (
    request: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ) => boolean | Promise<boolean>
  localPilotEnabled?: boolean
  localModelingReadiness?: LocalModelingReadiness
  onRetryLocalModeling?: () => void
  assistant?: 'zookeeper' | 'mini'
  onAssistantChange?: (assistant: 'zookeeper' | 'mini') => void
  miniBusy?: boolean
  miniTurns?: readonly MiniTurn[]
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

const getModeOption = (
  mode: MlCopilotModeId | undefined,
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined =>
  modeOptions?.find((option) => option.id === mode)

const getSelectableModeOption = (
  mode: MlCopilotModeId | undefined,
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined => {
  const option = getModeOption(mode, modeOptions)
  return option && !option.disabled ? option : undefined
}

const getFirstSelectableMode = (
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined =>
  modeOptions?.find((option) => !option.disabled)

export interface MlCopilotModesProps {
  anchor?: RefObject<HTMLElement | null>
  onClick: (mode: MlCopilotModeId) => void
  selected?: MlCopilotModeOption
  home?: boolean
  current?: MlCopilotModeId
  modeOptions: MlCopilotModeOption[]
}

const MlCopilotModes = (props: MlCopilotModesProps) => {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const selected = props.selected
  useCommandPanel(props.anchor, panel, 'effort')
  const options = (
    <Popover.Panel
      ref={props.anchor ? setPanel : undefined}
      className={`flex flex-col rounded-lg bg-default p-1 text-xs text-default shadow-lg ring-1 ring-black/10 dark:bg-2 dark:ring-white/10 ${props.anchor ? 'fixed z-50 max-w-[18rem]' : 'absolute bottom-full left-0 z-20 mb-1 w-72'}`}
    >
      {({ close }) => (
        <>
          <div className="px-2 py-1.5 text-xs font-medium text-2">
            Reasoning effort
          </div>
          {props.modeOptions.map((mode) => (
            <button
              type="button"
              key={mode.id}
              aria-pressed={props.current === mode.id}
              disabled={mode.disabled}
              onClick={() => {
                if (mode.disabled) return
                close()
                props.onClick(mode.id)
              }}
              className="m-0 flex w-full shrink-0 items-start gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left enabled:hover:bg-3 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid={`ml-copilot-effort-button-${mode.id}`}
            >
              <CustomIcon
                name={mode.icon}
                aria-hidden
                className="mt-0.5 h-4 w-4 shrink-0 text-2"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[13px] font-medium leading-5">
                  {mode.label}
                </span>
                <span className="text-xs leading-4 text-2">
                  {mode.description}
                </span>
                {mode.disabled && (
                  <span className="text-primary text-[11px] leading-tight">
                    Upgrade your plan to use this mode.
                  </span>
                )}
              </span>
              {props.current === mode.id && (
                <CustomIcon
                  name="checkmark"
                  aria-hidden
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                />
              )}
            </button>
          ))}
        </>
      )}
    </Popover.Panel>
  )
  return (
    <Popover className={styles.mode}>
      <Popover.Button
        data-testid="ml-copilot-efforts-button"
        aria-label={props.anchor ? 'Reasoning effort' : selected?.label}
        aria-description={props.anchor ? selected?.label : undefined}
        className={`${styles.modeButton} group m-0 flex h-7 max-w-full min-w-0 items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[13px] font-medium tracking-[-0.01em] text-default hover:bg-3 focus-visible:ring-1 focus-visible:ring-primary ui-open:bg-3`}
      >
        {selected && (
          <CustomIcon
            name={selected.icon}
            aria-hidden="true"
            className={`${styles.modeIcon} ${props.home ? styles.homeIcon : ''} h-4 w-4 flex-none`}
          />
        )}
        <span className={`${styles.modeLabel} min-w-0 truncate`}>
          {selected?.label ?? 'Reasoning effort'}
        </span>
        <CustomIcon
          name="caretDown"
          aria-hidden
          className={`flex-none ui-open:rotate-180 ${props.anchor ? 'h-4 w-4' : 'h-5 w-5'}`}
        />
        {selected && (
          <Tooltip
            position="top"
            keepInViewport
            wrapperClassName={styles.modeTooltip}
          >
            <span>{selected.label}</span>
          </Tooltip>
        )}
      </Popover.Button>

      {props.anchor ? createPortal(options, document.body) : options}
    </Popover>
  )
}

export interface ZookeeperExtraInputsProps {
  composer?: ZookeeperConversationProps['composer']
  anchor?: RefObject<HTMLElement | null>
  mode?: MlCopilotModeId
  onSetMode: (mode: MlCopilotModeId) => void
  onAttachFiles: () => void
  onCaptureScreenshot: () => void
  onAnnotateScreenshot: (viewport?: ZoodleViewport) => void
  attachmentsDisabled?: boolean
  isZoodleActive?: boolean
  modeOptions?: MlCopilotModeOption[]
}

function ZoodleViewportButton({
  viewport,
  onPick,
}: {
  viewport: ZoodleViewport
  onPick: () => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const element = button.current
    if (!element) return
    return autoUpdate(viewport.target, element, () => {
      const { left, top, width, height } =
        viewport.target.getBoundingClientRect()
      Object.assign(element.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      })
    })
  }, [viewport.target])

  return (
    <button
      ref={button}
      type="button"
      aria-label={`Annotate ${viewport.label}`}
      className={styles.viewportChoice}
      onClick={onPick}
    >
      <span>
        <CustomIcon name="sketch" aria-hidden className="size-4" />
        Click to annotate
      </span>
    </button>
  )
}

export const ZookeeperExtraInputs = (props: ZookeeperExtraInputsProps) => {
  const currentMode = getSelectableModeOption(props.mode, props.modeOptions)
  const modeOptions = props.modeOptions ?? []

  const home = props.composer?.home
  const viewports = props.composer?.zoodleViewports ?? []
  const canPick =
    viewports.length > 1 && !props.isZoodleActive && !props.attachmentsDisabled
  const [picking, setPicking] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!canPick) setPicking(false)
  }, [canPick])

  const captureActions = (
    <>
      <ActionButton
        Element="button"
        size="sm"
        iconOnly
        type="button"
        data-testid="ml-ephant-screenshot-button"
        onClick={props.onCaptureScreenshot}
        disabled={props.attachmentsDisabled}
        variant="secondary"
        aria-label="Capture viewport screenshot"
      >
        <CustomIcon name="camera" className="w-5 h-5" />
        <Tooltip position="top" hoverOnly={true}>
          <span>Capture viewport screenshot</span>
        </Tooltip>
      </ActionButton>

      <ActionButton
        Element="button"
        size="sm"
        type="button"
        data-testid="ml-ephant-annotate-screenshot-button"
        iconOnly={home}
        className={home ? undefined : styles.zoodleButton}
        onClick={() => {
          if (canPick) setPicking(true)
          else props.onAnnotateScreenshot()
        }}
        disabled={props.attachmentsDisabled && !props.isZoodleActive}
        aria-pressed={props.isZoodleActive ?? false}
        aria-haspopup={canPick ? 'dialog' : undefined}
        variant={props.isZoodleActive ? 'zookeeper' : 'secondary'}
        aria-label="Zoodle"
      >
        <CustomIcon name="sketch" className="w-5 h-5" />
        {!home && <span className={styles.zoodleLabel}>Zoodle</span>}
        <Tooltip position="top" keepInViewport>
          <span>Annotate a screenshot with Zoodle</span>
        </Tooltip>
      </ActionButton>
      {canPick && picking && (
        <Dialog
          open
          ref={picker}
          initialFocus={picker}
          tabIndex={-1}
          onClose={() => setPicking(false)}
          aria-label="Choose a view to annotate"
          className="fixed inset-0 z-50 outline-none"
        >
          <Dialog.Overlay className="fixed inset-0 bg-black/25" />
          <Dialog.Panel className="contents">
            {viewports.map((viewport) => (
              <ZoodleViewportButton
                key={viewport.id}
                viewport={viewport}
                onPick={() => {
                  setPicking(false)
                  props.onAnnotateScreenshot(viewport)
                }}
              />
            ))}
          </Dialog.Panel>
        </Dialog>
      )}
    </>
  )

  return (
    <div className={styles.extraInputs} data-testid="ml-ephant-extra-inputs">
      <div className={styles.tools}>
        {props.composer?.home && props.composer.projectPicker && (
          <div className={styles.picker}>{props.composer.projectPicker}</div>
        )}
        <ActionButton
          Element="button"
          size="sm"
          iconOnly
          type="button"
          data-testid="ml-ephant-attachments-button"
          onClick={props.onAttachFiles}
          disabled={props.attachmentsDisabled}
          variant="secondary"
          aria-label="Attach files"
        >
          <CustomIcon name="paperclip" className="w-5 h-5" />
          <Tooltip position="top" hoverOnly={true}>
            <span>Attach files</span>
          </Tooltip>
        </ActionButton>
        {(!home || props.composer?.previewCapture) && captureActions}
      </div>
      {SHOW_ZOOKEEPER_REASONING_MODE_DROPDOWN &&
        (currentMode || (props.composer && modeOptions.length > 0)) && (
          <MlCopilotModes
            anchor={props.anchor}
            onClick={props.onSetMode}
            current={props.mode}
            modeOptions={modeOptions}
            selected={currentMode}
            home={props.composer?.home}
          />
        )}
    </div>
  )
}

export const DummyContent = 'o|-<'

export type ZookeeperManagerPromptContext =
  | {
      type: 'selections'
      data: Selections
    }
  | {
      type: 'dummy'
      data: typeof DummyContent
    }

type SelectionModel = Pick<ModelingEditor, 'ast' | 'artifactGraph'>

export const ZookeeperSelectionModel = createContext<
  SelectionModel | undefined
>(undefined)

export interface ZookeeperContextsProps {
  contexts: ZookeeperManagerPromptContext[]
}

type SelectionContext = Extract<
  ZookeeperManagerPromptContext,
  { type: 'selections' }
>

function MlCopilotSelectionsContext({
  selections,
}: {
  selections: SelectionContext
}) {
  const model = useContext(ZookeeperSelectionModel)
  return model ? (
    <ZookeeperSelectionBadge selections={selections} model={model} />
  ) : (
    <LegacyZookeeperSelectionBadge selections={selections} />
  )
}

function LegacyZookeeperSelectionBadge({
  selections,
}: {
  selections: SelectionContext
}) {
  const { kclManager } = useSingletons()
  return <ZookeeperSelectionBadge selections={selections} model={kclManager} />
}

function ZookeeperSelectionBadge({
  selections,
  model,
}: {
  selections: SelectionContext
  model: SelectionModel
}) {
  const selectionText = getSelectionTypeDisplayText(
    model.ast,
    selections.data,
    model.artifactGraph
  )
  return selectionText ? (
    <button className="m-0 flex min-h-7 min-w-0 items-center gap-1 self-start rounded-md border-none bg-3 px-1.5 text-xs">
      <CustomIcon name="clipboardCheckmark" className="w-6 h-6 block" />
      {selectionText}
    </button>
  ) : null
}

interface ZookeeperConversationInputProps {
  className: string
  composerBoxRef?: RefObject<HTMLDivElement | null>
  commandPending?: boolean
  prompt: ComposerPrompt
  composer?: ZookeeperConversationProps['composer']
  contexts: ZookeeperManagerPromptContext[]
  onProcess: ZookeeperConversationProps['onProcess']
  onCancel: ZookeeperConversationProps['onCancel']
  onMigrateKcl?: ZookeeperConversationProps['onMigrateKcl']
  onRestoreMigration?: () => void
  hasPromptCompleted: ZookeeperConversationProps['hasPromptCompleted']
  disabled?: boolean
  needsReconnect: boolean
  defaultPrompt?: string
  hasAlreadySentPrompts: boolean
  initialMlCopilotMode?: MlCopilotModeId
  onMlCopilotModeChange?: (mode: MlCopilotModeId | undefined) => void
  isProcessing: boolean
  assistant?: ZookeeperConversationProps['assistant']
  miniBusy?: boolean
  queue: QueuedMessage[]
  onRemoveFromQueue: (id: string) => void
  modeOptions?: MlCopilotModeOption[]
  modeScopeKey?: string
}

export const ZookeeperConversationInput = (
  props: ZookeeperConversationInputProps
) => {
  const { registry, commands } = useApp()
  const localComposerBox = useRef<HTMLDivElement>(null)
  const composerBox = props.composerBoxRef ?? localComposerBox
  const refDiv = props.prompt.field
  const fileInputRef = useRef<HTMLInputElement>(null)
  const {
    draft,
    text: value,
    attachments,
  } = useDraftSnapshot(props.prompt.draft)
  const missingPaste = useSyncExternalStore(draft.subscribe, draft.missingPaste)
  const setValue = draft.setText
  const setAttachments = draft.setAttachments
  const [dictating, setDictating] = useState(false)
  const autoFocus = props.composer?.autoFocus
  useEffect(() => {
    if (autoFocus) refDiv.current?.focus()
  }, [autoFocus, refDiv])
  const [mode, setMode] = useState<MlCopilotModeId | undefined>(
    props.initialMlCopilotMode
  )
  const userHasPickedMode = useRef(false)
  const lastModeScopeKey = useRef(props.modeScopeKey)
  const completions = useComposerCompletions(
    registry,
    props.composer ? commands : undefined,
    !!props.composer &&
      !props.commandPending &&
      !dictating &&
      !attachments.length,
    value,
    composerBox,
    props.composer?.onCommand,
    () => setValue((current) => (current === value ? '' : current))
  )
  const commandLocked =
    completions.commandOpen || completions.executing || props.commandPending
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const previewCapture = props.composer?.previewCapture
  const [engineActive, setEngineActive] = useState(false)
  const releaseEngine = useRef<(() => Promise<void>) | undefined>(undefined)
  const captureZoodleImage = useRef<CaptureZoodleImage>(null)
  const [viewerAnnotation, setViewerAnnotation] = useState<{
    source: AreaCapture
    image: string
    tools: ReturnType<typeof createZoodleService>
  }>()
  const isZoodleActive = engineActive || !!viewerAnnotation
  const zoodleUpdates = useRef(Promise.resolve())
  const queueZoodleUpdate = useCallback((update: () => Promise<void>) => {
    zoodleUpdates.current = zoodleUpdates.current
      .then(update)
      .catch(reportRejection)
  }, [])

  const stopAnnotation = useCallback(() => {
    setEngineActive(false)
    setViewerAnnotation(undefined)
    const release = releaseEngine.current
    releaseEngine.current = undefined
    if (release) queueZoodleUpdate(release)
  }, [queueZoodleUpdate])

  // A retained input can switch drafts or lose its viewer without unmounting.
  useLayoutEffect(() => stopAnnotation, [draft, previewCapture, stopAnnotation])

  const zoodleViewports = props.composer?.zoodleViewports
  useLayoutEffect(() => {
    const source = viewerAnnotation?.source
    if (
      source &&
      source !== previewCapture &&
      !zoodleViewports?.some(({ target }) => target === source.target)
    )
      stopAnnotation()
  }, [previewCapture, stopAnnotation, viewerAnnotation, zoodleViewports])

  // Without this the cursor ends up at the start of the text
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
  const { modeOptions, onMlCopilotModeChange } = props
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

  useLayoutEffect(() => {
    const cursor = draft.cursor()
    if (cursor !== undefined) refDiv.current?.setSelectionRange(cursor, cursor)
  }, [draft, value, refDiv])
  const sending = useRef(false)
  const onClick = () => {
    if (props.disabled || commandLocked || sending.current) return
    const final = finishDictation(draft)
    if (final) {
      sending.current = true
      void final
        .then((success) => {
          sending.current = false
          if (success && draft.attachments() === attachments)
            submit(draft.text())
        })
        .catch(reportRejection)
      return
    }
    submit(completions.visiblePrompt)
  }
  const captureZoodleAttachment = (requireMarkup: boolean) => {
    try {
      const image = captureZoodleImage.current?.(requireMarkup)
      if (typeof image !== 'string') return image
      return dataUrlToFile(
        image,
        `annotated-viewport-screenshot-${crypto.randomUUID()}.png`
      )
    } catch (cause) {
      return new Error('Failed to capture Zoodle', { cause })
    }
  }

  function submit(value: string) {
    if (!value && attachments.length === 0) return
    if (!refDiv.current) return

    const zoodle = isZoodleActive ? captureZoodleAttachment(true) : undefined
    if (trap(zoodle)) return
    const files = attachments.map(({ file }) => file)
    if (zoodle) {
      files.push(zoodle)
      stopAnnotation()
    }

    const submitted = props.onProcess(
      value,
      getSelectableModeOption(mode, modeOptions)?.id,
      files
    )
    if (submitted instanceof Promise) {
      void submitted
        .then((accepted) => {
          if (!accepted) return
          setValue((draft) => (draft === value ? '' : draft))
          setAttachments((draft) =>
            draft.filter((attachment) => !attachments.includes(attachment))
          )
        })
        .catch(reportRejection)
    } else if (submitted !== false) {
      setValue('')
      setAttachments([])
    }
  }

  const deduplicateFileName = (
    name: string,
    existingNames: string[]
  ): string => {
    if (!existingNames.includes(name)) return name
    const dotIndex = fileNameHasExtension(name) ? name.lastIndexOf('.') : -1
    const base = dotIndex !== -1 ? name.slice(0, dotIndex) : name
    const ext = dotIndex !== -1 ? name.slice(dotIndex) : ''
    let i = 1
    while (existingNames.includes(`${base}-${i}${ext}`)) i++
    return `${base}-${i}${ext}`
  }

  const appendAttachments = (
    files: File[],
    { isPastedText = false }: { isPastedText?: boolean } = {}
  ) => {
    if (!files.length) return
    setAttachments((current) => {
      const next = [...current]
      for (const file of files) {
        const newName = deduplicateFileName(
          file.name,
          next.map((f) => f.file.name)
        )
        if (newName !== file.name) {
          next.push({
            file: new File([file], newName, {
              type: file.type,
              lastModified: file.lastModified,
            }),
            isPastedText,
          })
        } else {
          next.push({ file, isPastedText })
        }
      }
      return next
    })
  }

  const appendDataUrlAttachment = (dataUrl: string, fileName: string) => {
    const file = dataUrlToFile(dataUrl, fileName)
    if (err(file)) {
      return
    }
    appendAttachments([file])
  }

  const onAttachFiles = () => {
    if (props.disabled) return
    fileInputRef.current?.click()
  }

  const captureViewport = () => {
    if (previewCapture || props.composer?.home) return previewCapture?.capture()
    return registry.required(viewportScreenshotService).capture()
  }

  const onCaptureScreenshot = () => {
    if (props.disabled) return
    try {
      const dataUrl = captureViewport()
      if (!dataUrl) return
      appendDataUrlAttachment(
        dataUrl,
        `viewport-screenshot-${crypto.randomUUID()}.png`
      )
    } catch (e) {
      console.error('Failed to capture viewport screenshot', e)
    }
  }

  const attachZoodle = () => {
    const file = captureZoodleAttachment(false)
    if (trap(file) || !file) return
    appendAttachments([file])
    stopAnnotation()
  }

  const onAnnotateScreenshot = (viewport?: ZoodleViewport) => {
    if (isZoodleActive) {
      stopAnnotation()
      return
    }

    if (props.disabled) return
    try {
      const source = viewport ?? previewCapture
      if (viewport && !viewport.target.isConnected) return
      const dataUrl = viewport ? viewport.capture() : captureViewport()
      if (!dataUrl) return
      if (source) {
        setViewerAnnotation({
          source,
          image: dataUrl,
          tools: createZoodleService(),
        })
        return
      }
      setEngineActive(true)
      let release: (() => Promise<void>) | undefined
      // A cancel during installation waits for this session's disposer.
      releaseEngine.current = async () => {
        await release?.()
      }
      queueZoodleUpdate(async () => {
        try {
          release = await activateZoodleRuntimeExtension(registry, {
            imageDataUrl: dataUrl,
            captureImageRef: captureZoodleImage,
            onCancel: stopAnnotation,
            onAttach: attachZoodle,
          })
        } catch (reason) {
          setEngineActive(false)
          reportRejection(reason)
        }
      })
    } catch (e) {
      stopAnnotation()
      console.error('Failed to capture viewport screenshot for annotation', e)
    }
  }

  const onFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return

    appendAttachments(files)

    event.target.value = ''
  }

  const onRemoveAttachment = (index: number) => {
    setAttachments((current) => current.filter((_, i) => i !== index))
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (props.disabled || commandLocked) return
    if (isExternalFileDrag(e)) {
      setIsDraggingOver(true)
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // Only set to false if we're leaving the container (not entering a child)
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX
    const y = e.clientY
    if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) {
      setIsDraggingOver(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDraggingOver(false)
    if (props.disabled || commandLocked) return

    const files = Array.from(e.dataTransfer.files)
    if (!files.length) return

    appendAttachments(files)
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    if (props.disabled) return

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

  const selectionsContext = props.contexts.find(
    (
      context
    ): context is Extract<
      ZookeeperManagerPromptContext,
      { type: 'selections' }
    > => context.type === 'selections'
  )
  const home = props.composer?.home
  const newChat = props.composer?.onNewChat
  return (
    <fieldset
      className={`${styles.input} min-w-0 ${props.className}`}
      disabled={commandLocked}
    >
      {viewerAnnotation &&
        createPortal(
          <ViewportAnnotationOverlay
            imageDataUrl={viewerAnnotation.image}
            captureImageRef={captureZoodleImage}
            onCancel={stopAnnotation}
            onAttach={attachZoodle}
            zoodle={viewerAnnotation.tools}
          />,
          viewerAnnotation.source.target
        )}
      {newChat && (
        <AreaMenu>
          <NewChatButton
            onClick={(event) => {
              newChat(event)
              if (!event.currentTarget.closest('[data-layout-surface]'))
                refDiv.current?.focus()
            }}
          />
        </AreaMenu>
      )}
      {!home && props.composer?.projectPicker}
      <ZookeeperPromptField
        onIntroSweepEnd={props.composer?.onIntroSweepEnd}
        ref={composerBox}
        className={`flex min-h-0 flex-col px-2.5 pb-2.5 ${isDraggingOver ? 'outline outline-1 -outline-offset-1 outline-dashed outline-chat' : ''}`}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDraggingOver && (
          <div
            className={`${styles.dropTarget} absolute inset-0 bg-chat/10 text-chat flex items-center justify-center pointer-events-none z-10 rounded`}
          >
            <span className="text-sm font-medium">Drop files to attach</span>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={onFileInputChange}
          className="hidden"
        />
        <div className={styles.draft}>
          <textarea
            {...noAutofillInputProps}
            data-testid="ml-ephant-conversation-input"
            enterKeyHint="send"
            data-zookeeper-composer={props.composer ? '' : undefined}
            data-follow-up={props.composer?.existingChat || undefined}
            data-command-scope-preserve-focus={
              props.composer ? 'true' : undefined
            }
            rows={2}
            aria-label={
              props.assistant === 'mini'
                ? 'Ask Mini locally'
                : props.composer
                  ? 'Ask Zookeeper'
                  : 'Message Zookeeper'
            }
            aria-controls={
              completions.options.length ? completions.listId : undefined
            }
            aria-activedescendant={completions.activeId}
            onFocus={props.composer ? () => completions.focus() : undefined}
            onBlur={props.composer ? completions.blur : undefined}
            onChange={(event) => {
              setValue(event.target.value)
              if (dictating)
                draft.startSpeech(
                  event.target.selectionStart,
                  event.target.selectionEnd
                )
              completions.changed()
            }}
            value={completions.visiblePrompt}
            data-command-open={completions.commandOpen || undefined}
            ref={refDiv}
            placeholder={
              props.miniBusy
                ? 'Mini is working...'
                : props.isProcessing
                  ? 'Type a follow-up to queue...'
                  : props.hasAlreadySentPrompts
                    ? 'Ask a follow-up…'
                    : home
                      ? 'What would you like to design?'
                      : 'Describe your design...'
            }
            onKeyDown={(event) => {
              if (commandLocked) return
              if (completions.keyDown(event)) return
              submitPromptOnEnter(event, () => {
                if (completions.active) completions.run(completions.active)
                else onClick()
              })
            }}
            onPaste={handlePaste}
            className="w-full shrink-0 resize-none overflow-auto border-0 bg-transparent text-sm text-default placeholder:text-2 focus-visible:outline-none"
          ></textarea>
          {missingPaste ? (
            <div role="alert" className="flex items-center gap-2 text-xs">
              <span>
                Pasted text was not restored. Paste it again before sending.
              </span>
              <button
                type="button"
                className="underline"
                aria-label="Dismiss pasted text warning"
                onClick={draft.dismissMissingPaste}
              >
                Dismiss
              </button>
            </div>
          ) : attachments.some((item) => item.isPastedText) ? (
            <p className="text-xs text-2">
              Reloading removes pasted text attachments.
            </p>
          ) : null}
          {attachments.length > 0 && (
            <div
              className={`${styles.attachments} flex max-h-32 flex-wrap gap-1 overflow-y-auto py-1`}
            >
              {attachments.map(({ file, isPastedText }, index) => (
                <div
                  key={`${file.name}-${file.lastModified}-${file.size}`}
                  className={`relative flex max-w-full items-center gap-1 rounded-md bg-3 text-xs ${isImageMimetype(file.type) ? '' : 'py-1 pl-2 pr-8'}`}
                  title={file.name}
                >
                  <ZookeeperAttachment
                    file={file}
                    className="m-0 flex min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left text-xs focus-visible:ring-2 focus-visible:ring-chat"
                  >
                    <ZookeeperAttachmentPreview
                      file={file}
                      isPastedText={isPastedText}
                    />
                  </ZookeeperAttachment>
                  <button
                    type="button"
                    onClick={(event) => {
                      onRemoveAttachment(index)
                      // Keep keyboard users in the draft without opening a touch keyboard.
                      if (event.detail === 0) refDiv.current?.focus()
                    }}
                    className="group absolute right-0 top-0 m-0 flex h-6 w-6 items-center justify-center rounded-sm border-none bg-transparent p-0 hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-appForeground"
                    aria-label={
                      isImageMimetype(file.type)
                        ? `Remove image ${index + 1}`
                        : `Remove ${file.name}`
                    }
                  >
                    <CustomIcon
                      name="close"
                      className="h-5 w-5 rounded bg-3 text-2 group-hover:text-default"
                    />
                  </button>
                </div>
              ))}
            </div>
          )}
          {selectionsContext && (
            <MlCopilotSelectionsContext selections={selectionsContext} />
          )}
        </div>
        <div
          className={styles.actions}
          data-testid="ml-ephant-composer-actions"
        >
          {props.onRestoreMigration && (
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              className="basis-full"
              onClick={props.onRestoreMigration}
              disabled={props.disabled || !props.hasPromptCompleted}
            >
              Restore original files
            </ActionButton>
          )}
          {props.onMigrateKcl && (
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              className="basis-full"
              onClick={props.onMigrateKcl}
              disabled={props.disabled}
              tabIndex={0}
            >
              Migrate to KCL 3
            </ActionButton>
          )}
          <ZookeeperExtraInputs
            composer={props.composer}
            anchor={props.composer ? composerBox : undefined}
            mode={props.assistant === 'mini' ? undefined : mode}
            onSetMode={(m) => {
              userHasPickedMode.current = true
              setMode(m)
              props.onMlCopilotModeChange?.(m)
            }}
            onAttachFiles={onAttachFiles}
            onCaptureScreenshot={onCaptureScreenshot}
            onAnnotateScreenshot={onAnnotateScreenshot}
            attachmentsDisabled={
              props.disabled || commandLocked || props.assistant === 'mini'
            }
            isZoodleActive={isZoodleActive}
            modeOptions={props.assistant === 'mini' ? [] : props.modeOptions}
          />
          <div className={styles.submitGroup}>
            {props.composer && (
              <ComposerDictation
                disabled={!!props.disabled}
                onActiveChange={setDictating}
                owner={draft}
                persistent={props.prompt.persistent}
                onStart={() => {
                  const field = refDiv.current
                  if (field)
                    draft.startSpeech(field.selectionStart, field.selectionEnd)
                }}
                onTranscript={(words, final) =>
                  draft.insertSpeech(words, final)
                }
              />
            )}
            {(props.isProcessing || props.miniBusy) && (
              <ActionButton
                Element="button"
                type="button"
                size="md"
                iconOnly
                data-testid="ml-ephant-conversation-cancel-button"
                className={styles.submitAction}
                onClick={props.onCancel}
                variant="secondary"
                aria-label="Cancel"
              >
                <CustomIcon name="close" className="w-5 h-5" />
                <Tooltip position="top" hoverOnly={true}>
                  <span>Cancel</span>
                </Tooltip>
              </ActionButton>
            )}
            <ActionButton
              Element="button"
              type="button"
              size="md"
              iconOnly
              data-testid="ml-ephant-conversation-input-button"
              className={`${styles.submitAction} ${styles.send}`}
              disabled={props.disabled || props.miniBusy}
              onClick={onClick}
              variant="zookeeper"
              aria-label={props.isProcessing ? 'Queue' : 'Send'}
            >
              <CustomIcon name="arrowShortUp" className="w-5 h-5" />
              <Tooltip position="top" hoverOnly={true}>
                <span>{props.isProcessing ? 'Queue' : 'Send'}</span>
              </Tooltip>
            </ActionButton>
          </div>
        </div>
      </ZookeeperPromptField>
      {completions.options.length > 0 && (
        <ComposerCompletions completions={completions} />
      )}
      {!home && (
        <div className="px-1 text-balance text-center text-[11px] leading-4 text-2">
          {props.assistant === 'mini'
            ? 'Mini runs locally. Always verify changes.'
            : 'Zookeeper can make mistakes. Always verify information. We send selection context to help.'}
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
  const isMini = props.assistant === 'mini'
  const visibleQueue = isMini ? [] : props.queue
  const transcriptKey = `${props.draftKey ?? ''}:${props.assistant ?? 'zookeeper'}`
  const exchangesLength = isMini
    ? (props.miniTurns?.length ?? 0)
    : (props.conversation?.exchanges.length ?? 0)
  const hasMessages = exchangesLength > 0
  const lastExchange =
    !isMini && exchangesLength
      ? props.conversation?.exchanges[exchangesLength - 1]
      : undefined
  const isEndOfStream =
    isMini ||
    (hasMessages &&
      !hasBeenInterruptedOnLast(props.conversation?.exchanges ?? []))
  const lastResponse = lastExchange?.responses.at(-1)
  const failed = lastResponse && 'error' in lastResponse
  const lastResponseCount = lastExchange?.responses.length ?? 0
  const hasStructuredActivity =
    lastExchange?.responses.some(
      (response) => parseZookeeperActivity(response) !== undefined
    ) ?? false

  const previousScrollState = useRef({
    draftKey: transcriptKey,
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
      (previousScrollState.current.draftKey === transcriptKey &&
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
  }, [transcriptKey, hasMessages, stop])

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
  }, [hasMessages, stop, transcriptKey])

  useLayoutEffect(() => {
    const previous = previousScrollState.current
    const switchedChat = previous.draftKey !== transcriptKey
    previousScrollState.current = {
      draftKey: transcriptKey,
      length: exchangesLength,
      queued: visibleQueue.length,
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
    } else if (visibleQueue.length > previous.queued) {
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
    transcriptKey,
    props.conversation,
    props.isLoading,
    props.isProcessing,
    visibleQueue.length,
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
    !visibleQueue.length &&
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
      !visibleQueue.length &&
      !props.isLoadingAttachments &&
      !props.needsReconnect &&
      !props.showManualConnect &&
      !props.canLoadOlderMessages)
  const shouldShowWelcomeMessage =
    !isMini &&
    !home &&
    !floating &&
    !hasMessages &&
    isNonNullable(props.welcomeMessage)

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
    visibleQueue.length === 1 &&
    !props.needsReconnect &&
    !props.showManualConnect &&
    !props.isLoadingAttachments
      ? visibleQueue[0].id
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
              {!isMini && props.showManualConnect ? (
                <ConnectionRecovery
                  className="h-full min-h-[12rem] w-full"
                  title={props.connectionError ?? 'No internet connection.'}
                  description="Check your network connection, then click below to try again."
                  onReconnect={props.onReconnect}
                  reconnectDisabled={props.isClearingChat}
                />
              ) : !isMini && props.needsReconnect && props.connectionFailed ? (
                <ZookeeperConnectionErrorBanner
                  connectionError={props.connectionError}
                  accessDeniedCode={props.accessDeniedCode}
                  isClearingChat={props.isClearingChat}
                  onReconnect={props.onReconnect}
                  onNewChat={props.onNewChat}
                  onCheckBilling={props.onCheckBilling}
                  onOpenBilling={props.onOpenBilling}
                />
              ) : starting ? null : isMini || props.isLoading === false ? (
                <>
                  {shouldShowWelcomeMessage && (
                    <div data-testid="ml-ephant-conversation-welcome-section">
                      {props.welcomeMessage}
                    </div>
                  )}
                  {!isMini &&
                    (props.canLoadOlderMessages ||
                      props.olderMessagesError) && (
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
                  {isMini ? (
                    props.miniTurns?.map((turn) => (
                      <MiniTurnCard key={turn.id} turn={turn} />
                    ))
                  ) : hasMessages ? (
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
              {isMini && props.miniBusy && (
                <div role="status" className="mx-auto p-4 text-center">
                  <Loading isDummy={true} className="!text-chat">
                    Mini is working locally...
                  </Loading>
                </div>
              )}
              {!isMini && props.isLoadingAttachments && (
                <p role="status" className="px-4 py-2 text-xs text-2">
                  Progressively loading attachments into context...
                </p>
              )}
              {!starting && visibleQueue.length > 0 && (
                <div
                  className={`${styles.queue} flex flex-col gap-1 bg-default py-1`}
                >
                  <span className="text-xs text-3">Queued</span>
                  {visibleQueue.map((msg, index) => (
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
            {props.localPilotEnabled && (
              <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2 text-xs text-3">
                <div role="group" aria-label="Assistant" className="flex gap-1">
                  <ActionButton
                    Element="button"
                    type="button"
                    size="sm"
                    variant={props.assistant === 'mini' ? 'ghost' : 'secondary'}
                    aria-pressed={props.assistant !== 'mini'}
                    disabled={props.miniBusy}
                    onClick={() => props.onAssistantChange?.('zookeeper')}
                  >
                    Zookeeper · cloud
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    type="button"
                    size="sm"
                    variant={props.assistant === 'mini' ? 'secondary' : 'ghost'}
                    aria-pressed={props.assistant === 'mini'}
                    disabled={
                      props.miniBusy ||
                      props.localModelingReadiness?.status !== 'ready'
                    }
                    onClick={() => props.onAssistantChange?.('mini')}
                  >
                    Mini · local
                  </ActionButton>
                </div>
                {(props.localModelingReadiness?.status === 'ready' ||
                  props.localModelingReadiness?.status === 'error') && (
                  <span role="status">
                    {props.localModelingReadiness.status === 'ready'
                      ? 'Mini ready'
                      : `Mini unavailable: ${props.localModelingReadiness.reason}`}
                  </span>
                )}
                {props.localModelingReadiness?.status === 'error' &&
                  props.onRetryLocalModeling && (
                    <button type="button" onClick={props.onRetryLocalModeling}>
                      Retry
                    </button>
                  )}
              </div>
            )}
            <ZookeeperConversationInput
              className={emptyHome ? homeStyles.input : styles.composer}
              key={props.draftKey}
              prompt={prompt}
              composer={props.composer}
              contexts={props.contexts}
              disabled={props.disabled || (!isMini && props.isLoading)}
              hasPromptCompleted={props.hasPromptCompleted}
              needsReconnect={!isMini && props.needsReconnect}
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
              isProcessing={!isMini && props.isProcessing}
              assistant={props.assistant}
              miniBusy={props.miniBusy}
              queue={visibleQueue}
              onRemoveFromQueue={props.onRemoveFromQueue}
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
