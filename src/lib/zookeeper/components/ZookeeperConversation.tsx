import { ApplicationActivity } from '@src/lib/zookeeper/components/ApplicationActivity'
import { createContext, useContext } from 'react'
import type { ModelingEditor } from '@src/lib/kcl/modeling/document'
import { Popover } from '@headlessui/react'
import type { AttachmentRef, MlCopilotAccessDeniedCode } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import { ConnectionRecovery } from '@src/components/ConnectionRecovery'
import { CustomIcon } from '@src/components/CustomIcon'
import { ExchangeCard } from '@src/components/ExchangeCard'
import { isExternalFileDrag } from '@src/components/Explorer/utils'
import Loading from '@src/components/Loading'
import { MakeathonAnnouncement } from '@src/components/MakeathonAnnouncement'
import Tooltip from '@src/components/Tooltip'
import type { CaptureZoodleImage } from '@src/components/ViewportAnnotationOverlay'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp, useSingletons } from '@src/lib/boot'
import { isImageMimetype } from '@src/lib/mimeTypes'
import { fileNameHasExtension, getEXTWithPeriod } from '@src/lib/paths'
import { dataUrlToFile } from '@src/lib/screenshot'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { err, reportRejection } from '@src/lib/trap'
import { isNonNullable } from '@src/lib/utils'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import {
  ComposerCompletions,
  useComposerCompletions,
} from '@src/lib/zookeeper/components/ComposerCompletions'
import {
  ComposerDictation,
  finishDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'
import { ComposerLogo } from '@src/lib/zookeeper/components/ComposerLogo'
import styles from './Composer.module.css'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import {
  homeSlideDuration,
  prepareHomeChatTransition,
  useHomeChatTransition,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
import { ZookeeperConnectionErrorBanner } from '@src/lib/zookeeper/components/ZookeeperConnectionErrorBanner'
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
import {
  activateZoodleRuntimeExtension,
  deactivateZoodleRuntimeExtension,
} from '@src/registry/extensions/engineScene/zoodleRuntimeExtension'
import type { ChangeEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useCommandPanel } from '@src/lib/commandBar/useCommandPanel'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

const MAX_INLINE_PASTE_LENGTH = 5_000

export const SHOW_ZOOKEEPER_REASONING_MODE_DROPDOWN = true
export type { QueuedMessage }

export interface ZookeeperConversationProps {
  draftKey?: string
  composer?: {
    autoFocus: boolean
    onCommand?: () => void
    onNewChat?: () => void
    home?: boolean
    existingChat?: boolean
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
  ) => void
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
  userAvatarSrc?: string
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
  children: ReactNode
  current?: MlCopilotModeId
  modeOptions: MlCopilotModeOption[]
}

const MlCopilotModes = (props: MlCopilotModesProps) => {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  useCommandPanel(props.anchor, panel, 'effort')
  const options = (
    <Popover.Panel
      ref={props.anchor ? setPanel : undefined}
      className={`flex flex-col rounded-lg border b-4 bg-default p-1 text-xs text-default shadow-lg dark:bg-chalkboard-80 ${props.anchor ? 'fixed z-50 max-w-[18rem]' : 'absolute bottom-full left-0 z-20 mb-1 w-72'}`}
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
    <Popover className="relative min-w-0 max-w-full">
      <Popover.Button
        data-testid="ml-copilot-efforts-button"
        aria-label={props.anchor ? 'Reasoning effort' : undefined}
        className={`m-0 flex h-7 min-w-0 max-w-full items-center gap-1 ${props.anchor ? 'rounded-md border-0 bg-transparent px-1.5 text-xs font-medium text-2 hover:bg-3 hover:text-default ui-open:bg-3 ui-open:text-default' : 'rounded-sm bg-default pl-1 pr-1.5'}`}
      >
        {props.children}
        <CustomIcon
          name={props.anchor ? 'caretDown' : 'caretUp'}
          aria-hidden
          className={`flex-none ui-open:rotate-180 ${props.anchor ? 'h-4 w-4' : 'h-5 w-5'}`}
        />
      </Popover.Button>

      {props.anchor ? createPortal(options, document.body) : options}
    </Popover>
  )
}

export interface ZookeeperExtraInputsProps {
  hideReasoning?: boolean
  context?: Extract<ZookeeperManagerPromptContext, { type: 'selections' }>
  mode?: MlCopilotModeId
  onSetMode: (mode: MlCopilotModeId) => void
  onCaptureScreenshot: () => void
  onAnnotateScreenshot: () => void
  attachmentsDisabled?: boolean
  isZoodleActive?: boolean
  modeOptions?: MlCopilotModeOption[]
}

export const ZookeeperExtraInputs = (props: ZookeeperExtraInputsProps) => {
  const currentMode = getSelectableModeOption(props.mode, props.modeOptions)
  const modeOptions = props.modeOptions ?? []

  return (
    <div
      className="flex min-w-0 flex-wrap items-center justify-end gap-1"
      data-testid="ml-ephant-extra-inputs"
    >
      <div className="mr-auto flex min-w-0 flex-wrap items-center gap-1">
        {props.context && (
          <MlCopilotSelectionsContext selections={props.context} />
        )}
        {!props.hideReasoning &&
          SHOW_ZOOKEEPER_REASONING_MODE_DROPDOWN &&
          currentMode && (
            <MlCopilotModes
              onClick={props.onSetMode}
              current={props.mode}
              modeOptions={modeOptions}
            >
              <CustomIcon
                name={currentMode.icon}
                className="w-5 h-5 flex-none"
              />
              <span className="min-w-0 truncate">{currentMode.label}</span>
            </MlCopilotModes>
          )}
        <button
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
          iconOnly
          type="button"
          data-testid="ml-ephant-annotate-screenshot-button"
          onClick={props.onAnnotateScreenshot}
          disabled={props.attachmentsDisabled && !props.isZoodleActive}
          aria-pressed={props.isZoodleActive ?? false}
          variant={props.isZoodleActive ? 'zookeeper' : 'secondary'}
          aria-label="Zoodle"
        >
          <CustomIcon name="sketch" className="w-5 h-5" />
          <Tooltip position="top" hoverOnly={true}>
            <span>Zoodle</span>
          </Tooltip>
        </ActionButton>
      </div>
      {SHOW_ZOOKEEPER_REASONING_MODE_DROPDOWN && currentMode && (
        <MlCopilotModes
          onClick={props.onSetMode}
          current={props.mode}
          modeOptions={modeOptions}
        >
          <CustomIcon
            name={currentMode.icon}
            aria-hidden="true"
            className={`${styles.modeIcon} h-4 w-4 flex-none`}
          />
          <span className="min-w-0 truncate">{currentMode.label}</span>
        </MlCopilotModes>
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
    <button className="m-0 flex min-h-7 min-w-0 items-center gap-1 rounded-md border-none bg-3 px-1.5 text-xs">
      <CustomIcon name="clipboardCheckmark" className="w-6 h-6 block" />
      {selectionText}
    </button>
  ) : null
}

interface ZookeeperConversationInputProps {
  className: string
  composerBoxRef?: RefObject<HTMLDivElement | null>
  commandPending?: boolean
  draftKey?: string
  composer?: ZookeeperConversationProps['composer']
  contexts: ZookeeperManagerPromptContext[]
  onProcess:
    | ZookeeperConversationProps['onProcess']
    | ((
        value: string,
        mode: MlCopilotModeId | undefined,
        files: File[]
      ) => Promise<boolean>)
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
  queue: QueuedMessage[]
  onRemoveFromQueue: (id: string) => void
  modeOptions?: MlCopilotModeOption[]
  modeScopeKey?: string
}

// Let the textarea measure wrapped lines while its frame animates independently.
function observePromptHeight(frame: HTMLDivElement | null) {
  const field = frame?.querySelector('textarea')
  if (!frame || !field || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0]?.blockSize
    if (height) frame.style.setProperty('--prompt-height', `${height}px`)
  })
  observer.observe(field, { box: 'border-box' })
  return () => observer.disconnect()
}

function observeAttachmentHeight(tray: HTMLDivElement | null) {
  const previews = tray?.firstElementChild
  if (!tray || !previews || typeof ResizeObserver === 'undefined') return

  const update = () => {
    const { height } = previews.getBoundingClientRect()
    tray.style.setProperty('--attachment-height', `${height}px`)
  }
  update()
  const observer = new ResizeObserver(update)
  observer.observe(previews, { box: 'border-box' })
  return () => observer.disconnect()
}

export const ZookeeperConversationInput = (
  props: ZookeeperConversationInputProps
) => {
  const { registry, commands } = useApp()
  const localComposerBox = useRef<HTMLDivElement>(null)
  const composerBox = props.composerBoxRef ?? localComposerBox
  const refDiv = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { draft, text: value, attachments } = useComposerDraft(props.draftKey)
  const setValue = draft.setText
  const setAttachments = draft.setAttachments
  const [dictating, setDictating] = useState(false)
  const autoFocus = props.composer?.autoFocus
  useEffect(() => {
    if (autoFocus) refDiv.current?.focus()
  }, [autoFocus])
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
  const [isZoodleActive, setIsZoodleActive] = useState(false)
  const captureZoodleImage = useRef<CaptureZoodleImage>(null)
  const zoodleUpdates = useRef(Promise.resolve())
  const queueZoodleUpdate = useCallback((update: () => Promise<void>) => {
    zoodleUpdates.current = zoodleUpdates.current
      .then(update)
      .catch(reportRejection)
  }, [])

  const stopZoodleRuntimeExtension = useCallback(() => {
    setIsZoodleActive(false)
    queueZoodleUpdate(() => deactivateZoodleRuntimeExtension(registry))
  }, [queueZoodleUpdate, registry])

  useEffect(() => {
    return () => {
      stopZoodleRuntimeExtension()
    }
  }, [stopZoodleRuntimeExtension])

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
  }, [draft, value])
  const sending = useRef(false)
  const onClick = () => {
    if (props.disabled || commandLocked || sending.current) return
    const final = finishDictation(draft)
    if (final) {
      sending.current = true
      void final
        .then((success) => {
          sending.current = false
          if (success) submit(draft.text())
        })
        .catch(reportRejection)
      return
    }
    submit(completions.visiblePrompt)
  }
  function submit(value: string) {
    if (!value && attachments.length === 0) return
    if (!refDiv.current) return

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
    } else {
      setValue('')
      setAttachments([])
    }
  }

  const deduplicateFileName = (
    name: string,
    existingNames: string[]
  ): string => {
    if (!existingNames.includes(name)) return name
    const dotIndex = name.lastIndexOf('.')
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

  const onCaptureScreenshot = () => {
    if (props.disabled) return
    try {
      const dataUrl = registry.required(viewportScreenshotService).capture()
      if (!dataUrl) return
      appendDataUrlAttachment(
        dataUrl,
        `viewport-screenshot-${crypto.randomUUID()}.png`
      )
    } catch (e) {
      console.error('Failed to capture viewport screenshot', e)
    }
  }

  const onAnnotateScreenshot = () => {
    if (isZoodleActive) {
      stopZoodleRuntimeExtension()
      return
    }

    if (props.disabled) return
    try {
      const dataUrl = registry.required(viewportScreenshotService).capture()
      if (!dataUrl) return
      setIsZoodleActive(true)
      queueZoodleUpdate(() =>
        activateZoodleRuntimeExtension(registry, {
          imageDataUrl: dataUrl,
          captureImageRef: captureZoodleImage,
          onCancel: stopZoodleRuntimeExtension,
          onAttach: () => {
            const file = captureZoodleAttachment(false)
            if (trap(file) || !file) return
            appendAttachments([file])
            stopZoodleRuntimeExtension()
          },
        }).catch((reason) => {
          setIsZoodleActive(false)
          reportRejection(reason)
        })
      )
    } catch (e) {
      setIsZoodleActive(false)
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
  const highlightSend =
    !props.disabled &&
    (completions.visiblePrompt.trim().length > 0 || attachments.length > 0)
  const fieldClassName = home
    ? `${styles.field} ${styles.homeField} bg-transparent px-3 py-2 text-[13px] leading-5 placeholder:text-2`
    : `min-h-0 bg-transparent text-sm ${props.composer ? styles.field : ''}`
  const extraInputs = !home && (
    <ZookeeperExtraInputs
      hideReasoning={!!props.composer}
      context={selectionsContext}
      mode={mode}
      onSetMode={(m) => {
        userHasPickedMode.current = true
        setMode(m)
        props.onMlCopilotModeChange?.(m)
      }}
      onCaptureScreenshot={onCaptureScreenshot}
      onAnnotateScreenshot={onAnnotateScreenshot}
      attachmentsDisabled={props.disabled}
      isZoodleActive={isZoodleActive}
      modeOptions={props.modeOptions}
    />
  )

  const reasoning = props.composer && !!modeOptions?.length && (
    <div className={styles.reasoning}>
      <MlCopilotModes
        anchor={composerBox}
        onClick={(selected) => {
          userHasPickedMode.current = true
          setMode(selected)
          props.onMlCopilotModeChange?.(selected)
        }}
        current={mode}
        modeOptions={modeOptions}
      >
        <span className="truncate">
          {getSelectableModeOption(mode, modeOptions)?.label ??
            'Reasoning effort'}
        </span>
      </MlCopilotModes>
    </div>
  )

  return (
    <fieldset className={`min-w-0 ${props.className}`} disabled={commandLocked}>
      {newChat && (
        <AreaMenu>
          <NewChatButton
            onClick={() => {
              newChat()
              refDiv.current?.focus()
            }}
          />
        </AreaMenu>
      )}
      <ZookeeperPromptField
        ref={composerBox}
        className={`relative flex min-h-0 flex-col ${home ? '' : 'gap-2 border b-4 p-2 focus-within:b-default'} ${isDraggingOver && !home ? 'border-ml-green border-dashed' : ''}`}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDraggingOver && (
          <div className="absolute inset-0 bg-ml-green/10 flex items-center justify-center pointer-events-none z-10 rounded">
            <span className="text-sm text-ml-green font-medium">
              Drop files to attach
            </span>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={onFileInputChange}
          className="hidden"
        />
        <textarea
          {...noAutofillInputProps}
          data-testid="ml-ephant-conversation-input"
          enterKeyHint="send"
          data-zookeeper-composer={props.composer ? '' : undefined}
          data-command-scope-preserve-focus={
            props.composer ? 'true' : undefined
          }
          rows={2}
          aria-label={props.composer ? 'Ask Zookeeper' : 'Message Zookeeper'}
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
            props.isProcessing
              ? 'Type a follow-up to queue...'
              : props.hasAlreadySentPrompts
                ? 'Ask a follow-up…'
                : 'What would you like to do?'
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
          className="w-full resize-none overflow-auto border-0 bg-transparent text-sm text-default placeholder:text-2 focus-visible:outline-none"
        ></textarea>
        {attachments.length > 0 && (
          <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto py-1">
            {attachments.map(({ file, isPastedText }, index) => (
              <div
                key={`${file.name}-${file.lastModified}-${file.size}`}
                className={`relative flex max-w-full items-center gap-1 rounded-md bg-3 text-xs ${isImageMimetype(file.type) ? '' : 'py-1 pl-2 pr-8'}`}
                title={file.name}
              >
                <ZookeeperAttachment
                  file={file}
                  className="m-0 flex min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left text-xs focus-visible:ring-2 focus-visible:ring-ml-green"
                >
                  <ZookeeperAttachment
                    file={file}
                    className="m-0 flex min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left text-xs focus-visible:ring-2 focus-visible:ring-ml-green"
                  >
                    <ZookeeperAttachmentPreview
                      file={file}
                      isPastedText={isPastedText}
                    />
                  </ZookeeperAttachment>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(index)}
                    className={`group absolute right-0 top-0 m-0 flex h-6 w-6 items-center justify-center rounded-sm border-none bg-transparent p-0 hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-appForeground ${isImageMimetype(file.type) ? '' : 'bottom-0 my-auto'}`}
                    aria-label={
                      isImageMimetype(file.type)
                        ? `Remove image ${index + 1}`
                        : `Remove ${file.name}`
                    }
                  >
                    <CustomIcon
                      name="close"
                      className="w-5 h-5 rounded-sm bg-chalkboard-20 text-chalkboard-80 dark:bg-chalkboard-80 dark:text-chalkboard-20 group-hover:brightness-110"
                    />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div
          ref={props.composer ? observePromptHeight : undefined}
          className={
            home
              ? `${styles.prompt} rounded-lg bg-2 has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-primary`
              : props.composer
                ? styles.prompt
                : undefined
          }
        >
          <textarea
            {...noAutofillInputProps}
            data-testid="ml-ephant-conversation-input"
            enterKeyHint="send"
            data-zookeeper-composer={props.composer ? '' : undefined}
            data-command-scope-preserve-focus={
              props.composer ? 'true' : undefined
            }
            aria-label={props.composer ? 'Ask Zookeeper' : undefined}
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
              props.isProcessing
                ? 'Type a follow-up to queue...'
                : props.composer
                  ? home
                    ? 'What would you like to design?'
                    : 'Ask Zookeeper'
                  : props.hasAlreadySentPrompts
                    ? ''
                    : 'Create a gear with 10 teeth and use sensible defaults for everything else...'
            }
            onKeyDown={(event) => {
              if (completions.keyDown(event)) return
              submitPromptOnEnter(event, () => {
                if (completions.active) completions.run(completions.active)
                else onClick()
              })
            }}
            onPaste={handlePaste}
            className={`w-full overflow-auto outline-none ${fieldClassName}`}
            style={props.composer ? undefined : { height: '3lh' }}
          ></textarea>
          {reasoning}
        </div>
        <div
          className={
            home
              ? styles.homeActions
              : props.composer
                ? styles.actions
                : 'grid grid-cols-[minmax(0,1fr)_auto] items-end gap-1'
          }
          data-testid="ml-ephant-composer-actions"
        >
          {props.composer && (
            <ComposerDictation
              idleContent={
                <div className={styles.projectControls}>
                  {props.composer.projectPicker}
                  {newChat && (
                    <NewChatButton
                      onClick={() => {
                        newChat()
                        refDiv.current?.focus()
                      }}
                    />
                  )}
                </div>
              }
              disabled={!!props.disabled}
              onActiveChange={setDictating}
              owner={draft}
              persistent={!!props.draftKey}
              onStart={() => {
                const field = refDiv.current
                if (field)
                  draft.startSpeech(field.selectionStart, field.selectionEnd)
              }}
              onDiscard={() => {
                draft.setText('')
                draft.setAttachments([])
              }}
              onTranscript={(words, final) => draft.insertSpeech(words, final)}
            />
          )}
          {extraInputs}
          <div className="flex flex-none flex-row gap-1">
            {props.onRestoreMigration && (
              <ActionButton
                Element="button"
                type="button"
                className="h-7 whitespace-nowrap disabled:opacity-60"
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
                className="h-7 whitespace-nowrap disabled:opacity-60"
                onClick={props.onMigrateKcl}
                disabled={props.disabled}
                tabIndex={0}
              >
                Migrate to KCL 3
              </ActionButton>
            )}
            {props.isProcessing && (
              <button
                type="button"
                aria-label="Cancel"
                data-testid="ml-ephant-conversation-cancel-button"
                onClick={props.onCancel}
                className="m-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border-none bg-destroy-10 p-0 text-destroy-80 dark:bg-destroy-80 dark:text-destroy-10 group-hover:brightness-110"
              >
                <CustomIcon
                  name="close"
                  aria-hidden="true"
                  className="w-5 h-5"
                />
                <Tooltip position="top" hoverOnly={true}>
                  <span>Cancel</span>
                </Tooltip>
              </ActionButton>
            )}
            <ActionButton
              Element="button"
              type="button"
              size="sm"
              iconOnly
              data-testid="ml-ephant-conversation-input-button"
              disabled={props.disabled}
              onClick={onClick}
              aria-label={props.isProcessing ? 'Queue' : 'Send'}
              className={`${styles.send} m-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border-none p-0 ${highlightSend ? 'bg-ml-green hover:bg-ml-green text-chalkboard-100' : 'bg-3/60 text-default enabled:hover:bg-3'}`}
            >
              <CustomIcon name="arrowShortUp" className="w-5 h-5" />
              <Tooltip position="top" hoverOnly={true}>
                <span>{props.isProcessing ? 'Queue' : 'Send'}</span>
              </Tooltip>
            </ActionButton>
          </div>
        </div>
      </div>
      {completions.options.length > 0 && (
        <ComposerCompletions completions={completions} />
      )}
      {!home && (
        <div className="text-3 text-xs">
          Zookeeper can make mistakes. We send selection context to help. Always
          verify information.
        </div>
      )}
    </fieldset>
  )
}

export const ZookeeperConversation = (props: ZookeeperConversationProps) => {
  const refScroll = useRef<HTMLDivElement>(null)
  const hideScrollbarTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(hideScrollbarTimer.current), [])
  const shouldFollowActivityRef = useRef(true)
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
  const lastResponseCount = lastExchange?.responses.length ?? 0
  const hasStructuredActivity =
    lastExchange?.responses.some(
      (response) => parseZookeeperActivity(response) !== undefined
    ) ?? false

  const previousScrollState = useRef({
    draftKey: props.draftKey,
    length: 0,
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
    historyAnchor.current = undefined
    shouldFollowActivityRef.current = true
    const scroll = refScroll.current
    if (!scroll || !hasMessages) return

    // Recent Chats can select a cached conversation before its Area is visible.
    const showLatest = () =>
      scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
    if (scroll.clientHeight || typeof ResizeObserver === 'undefined') {
      showLatest()
      return
    }
    const observer = new ResizeObserver(() => {
      if (!scroll.clientHeight) return
      observer.disconnect()
      showLatest()
    })
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [props.draftKey, hasMessages])

  useLayoutEffect(() => {
    const previous = previousScrollState.current
    const switchedChat = previous.draftKey !== props.draftKey
    previousScrollState.current = {
      draftKey: props.draftKey,
      length: exchangesLength,
      loaded: !props.isLoading,
      isEndOfStream,
      lastResponseCount,
      hasStructuredActivity,
    }
    const scroll = refScroll.current
    if (!scroll || switchedChat || !previous.length || !exchangesLength) return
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
      }
      const newTurn =
        previous.loaded &&
        exchangesLength === previous.length + 1 &&
        props.isProcessing &&
        lastExchange?.request?.type === 'user'
      if (newTurn) animateNewTurn(scroll, previous.length === 0)
      if (newTurn || exchangesLength === previous.length) {
        follow(scroll)
      } else {
        stop()
        scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
      }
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
    lastExchange?.request,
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
        <div key={key} data-zookeeper-exchange className={styles.exchange}>
          <ExchangeCard
            {...exchange}
            userAvatar={props.userAvatarSrc}
            onBeforeActivityToggle={onBeforeActivityToggle}
            isLastResponse={isLastResponse}
            attachmentFetches={props.attachmentFetches}
            onFetchAttachment={props.onFetchAttachment}
          />
          {exchange.request?.type === 'user' &&
            exchange.request.correlation_id && (
              <ApplicationActivity
                requestId={exchange.request.correlation_id}
                follow={
                  isLastResponse
                    ? { scroll: refScroll, enabled: shouldFollowActivityRef }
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
      !props.isLoadingAttachments &&
      !props.needsReconnect &&
      !props.showManualConnect &&
      !props.canLoadOlderMessages)
  const shouldShowWelcomeMessage =
    !home && !floating && isNonNullable(props.welcomeMessage)

  const { registry } = useApp()
  const scene =
    props.composer && !floating
      ? emptyHome || shouldShowWelcomeMessage
        ? 'welcome'
        : 'chat'
      : undefined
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
      className={`relative min-h-0 min-w-0 ${emptyHome ? 'my-auto max-h-full overflow-auto' : ''} ${floating && !promptOnly ? 'h-[min(30rem,65vh)]' : ''} ${promptOnly ? '' : 'flex-1'}`}
    >
      <div className={promptOnly ? undefined : 'absolute inset-0'}>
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
                : 'relative flex min-h-8 flex-1 flex-col justify-end overflow-hidden'
            }
          >
            <div
              className={`${styles.transcript} min-h-0 overflow-auto ${props.showManualConnect ? 'h-full' : ''}`}
              ref={refScroll}
              data-testid="zookeeper-conversation-scroll"
              onWheel={stop}
              onTouchStart={stop}
              onPointerDown={stop}
              onScroll={(event) => {
                const element = event.currentTarget
                element.dataset.scrolling = ''
                window.clearTimeout(hideScrollbarTimer.current)
                hideScrollbarTimer.current = window.setTimeout(() => {
                  delete element.dataset.scrolling
                }, 700)
                shouldFollowActivityRef.current =
                  element.scrollHeight -
                    element.scrollTop -
                    element.clientHeight <
                  64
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
                          type="button"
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
                        <div
                          className="m-4 flex flex-col gap-2 rounded-md border border-ml-green bg-ml-green/10 p-4 text-left dark:border-ml-green dark:bg-ml-green/10"
                          role="status"
                        >
                          <p className="font-semibold">
                            {props.isResumingInterruptedTurn
                              ? 'Resuming your request...'
                              : 'This request was interrupted before it finished.'}
                          </p>
                          {!props.isResumingInterruptedTurn && (
                            <>
                              <p className="text-sm text-chalkboard-70 dark:text-chalkboard-30">
                                Review the current project, then resume when
                                you're ready.
                              </p>
                              <ActionButton
                                Element="button"
                                variant="zookeeper"
                                size="sm"
                                type="button"
                                aria-label="Resume interrupted request"
                                className="h-7 w-fit focus-visible:outline-appForeground"
                                iconStart={{ icon: 'arrowRight' }}
                                onClick={props.onResumeInterruptedTurn}
                                tabIndex={0}
                              >
                                Resume interrupted request
                              </ActionButton>
                            </>
                          )}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </>
              ) : (
                <div className="text-center p-4">
                  <Loading isDummy={true} className="!text-ml-green">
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
            </div>
          </div>
          {!starting && props.queue.length > 0 && (
            <div className="border-t b-4 px-4 py-2 flex flex-col gap-1">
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
          <div
            data-zookeeper-column=""
            className={
              home
                ? `${styles.home} flex shrink-0 flex-col gap-6 p-4`
                : 'flex shrink-0 flex-col border-t b-4'
            }
          >
            {emptyHome && <ComposerLogo visible />}
            <ZookeeperConversationInput
              className={emptyHome ? homeStyles.input : styles.composer}
              key={props.draftKey}
              draftKey={props.draftKey}
              composer={props.composer}
              contexts={props.contexts}
              disabled={props.disabled || props.isLoading}
              hasPromptCompleted={props.hasPromptCompleted}
              needsReconnect={props.needsReconnect}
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
              queue={props.queue}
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
