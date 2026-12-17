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
import { err, reportRejection, trap } from '@src/lib/trap'
import { isNonNullable } from '@src/lib/utils'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import {
  animateNewTurn,
  animateShortThread,
  useConversationMotion,
} from '@src/lib/zookeeper/components/useConversationMotion'
import { ZookeeperPromptField } from '@src/lib/zookeeper/components/ZookeeperPromptField'
import styles from './ZookeeperConversation.module.css'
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
import type { ChangeEvent, ReactNode } from 'react'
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
  onClick: (mode: MlCopilotModeId) => void
  children: ReactNode
  current?: MlCopilotModeId
  modeOptions: MlCopilotModeOption[]
}

const MlCopilotModes = (props: MlCopilotModesProps) => {
  return (
    <>
      <Popover className="min-w-0 max-w-full">
        <Popover.Button
          data-testid="ml-copilot-efforts-button"
          className="group m-0 flex h-7 max-w-full min-w-0 items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[13px] font-medium tracking-[-0.01em] text-default hover:bg-3 focus-visible:ring-1 focus-visible:ring-primary ui-open:bg-3"
        >
          {props.children}
          <CustomIcon
            name="caretDown"
            aria-hidden="true"
            className="h-4 w-4 flex-none opacity-60 group-hover:opacity-100 ui-open:rotate-180 motion-safe:transition-transform"
          />
        </Popover.Button>

        <Popover.Panel
          className={`${styles.modeMenu} rounded-lg bg-default p-1 text-xs shadow-lg ring-1 ring-black/10 dark:bg-2 dark:ring-white/10`}
        >
          {({ close }) => (
            <>
              {props.modeOptions.map((mode) => (
                <button
                  type="button"
                  key={mode.id}
                  disabled={mode.disabled}
                  onClick={() => {
                    if (mode.disabled) return
                    close()
                    props.onClick(mode.id)
                  }}
                  aria-pressed={props.current === mode.id}
                  className="m-0 flex w-full items-start gap-2 rounded-md border-0 bg-transparent p-2 text-left hover:bg-2 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary aria-pressed:bg-primary/10 disabled:opacity-60 dark:hover:bg-3"
                  data-testid={`ml-copilot-effort-button-${mode.id}`}
                >
                  <CustomIcon
                    name={mode.icon}
                    className="w-5 h-5 shrink-0 mt-0.5"
                  />
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-medium">{mode.label}</span>
                    <span className="text-2 text-xs leading-snug">
                      {mode.description}
                    </span>
                    {mode.disabled && (
                      <span className="text-primary text-[11px] leading-tight">
                        Upgrade your plan to use this mode.
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </>
          )}
        </Popover.Panel>
      </Popover>
    </>
  )
}

export interface ZookeeperExtraInputsProps {
  context?: Extract<ZookeeperManagerPromptContext, { type: 'selections' }>
  mode?: MlCopilotModeId
  onSetMode: (mode: MlCopilotModeId) => void
  onAttachFiles: () => void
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
  queue: QueuedMessage[]
  onRemoveFromQueue: (id: string) => void
  modeOptions?: MlCopilotModeOption[]
  modeScopeKey?: string
}

export const ZookeeperConversationInput = (
  props: ZookeeperConversationInputProps
) => {
  const { registry } = useApp()
  const refDiv = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState<string>('')
  const [mode, setMode] = useState<MlCopilotModeId | undefined>(
    props.initialMlCopilotMode
  )
  const userHasPickedMode = useRef(false)
  const lastModeScopeKey = useRef(props.modeScopeKey)
  const [attachments, setAttachments] = useState<
    { file: File; isPastedText: boolean }[]
  >([])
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
  useEffect(() => setValue(props.defaultPrompt || ''), [props.defaultPrompt])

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

  const onClick = () => {
    if (props.disabled) return

    if (!value && attachments.length === 0) return
    if (!refDiv.current) return

    const zoodle = isZoodleActive ? captureZoodleAttachment(true) : undefined
    if (trap(zoodle)) return
    const files = attachments.map(({ file }) => file)
    if (zoodle) {
      files.push(zoodle)
      stopZoodleRuntimeExtension()
    }

    props.onProcess(
      value,
      getSelectableModeOption(mode, modeOptions)?.id,
      files
    )
    setValue('')
    setAttachments([])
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
    if (props.disabled) return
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
    if (props.disabled) return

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

  return (
    <div className={styles.composer}>
      <ZookeeperPromptField
        className={`flex min-h-0 flex-col px-1.5 pb-1.5 ${isDraggingOver ? 'outline outline-1 -outline-offset-1 outline-dashed outline-ml-green' : ''}`}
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
          aria-label="Message Zookeeper"
          rows={2}
          enterKeyHint="send"
          onChange={(e) => setValue(e.target.value)}
          value={value}
          ref={refDiv}
          placeholder={
            props.isProcessing
              ? 'Type a follow-up to queue...'
              : props.hasAlreadySentPrompts
                ? 'Ask a follow-up…'
                : 'What would you like to do?'
          }
          onKeyDown={(event) => submitPromptOnEnter(event, onClick)}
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
                  <ZookeeperAttachmentPreview
                    file={file}
                    isPastedText={isPastedText}
                  />
                </ZookeeperAttachment>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(index)}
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
        <div
          className="relative grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 gap-y-1"
          data-testid="ml-ephant-composer-actions"
        >
          {props.onRestoreMigration && (
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              className="col-span-full"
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
              className="col-span-full"
              onClick={props.onMigrateKcl}
              disabled={props.disabled}
              tabIndex={0}
            >
              Migrate to KCL 3
            </ActionButton>
          )}
          <ZookeeperExtraInputs
            context={selectionsContext}
            mode={mode}
            onSetMode={(m) => {
              userHasPickedMode.current = true
              setMode(m)
              props.onMlCopilotModeChange?.(m)
            }}
            onAttachFiles={onAttachFiles}
            onCaptureScreenshot={onCaptureScreenshot}
            onAnnotateScreenshot={onAnnotateScreenshot}
            attachmentsDisabled={props.disabled}
            isZoodleActive={isZoodleActive}
            modeOptions={props.modeOptions}
          />
          <div className="flex items-center gap-2">
            {props.isProcessing && (
              <ActionButton
                Element="button"
                type="button"
                size="sm"
                iconOnly
                data-testid="ml-ephant-conversation-cancel-button"
                onClick={props.onCancel}
                variant="destructive"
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
              size="sm"
              iconOnly
              data-testid="ml-ephant-conversation-input-button"
              disabled={props.disabled}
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
      <div className="px-1 text-center text-[11px] leading-4 text-2">
        Zookeeper can make mistakes. We send selection context to help. Always
        verify information.
      </div>
    </div>
  )
}

export const ZookeeperConversation = (props: ZookeeperConversationProps) => {
  const refScroll = useRef<HTMLDivElement>(null)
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
    const scroll = refScroll.current
    if (!scroll || !hasMessages || typeof ResizeObserver === 'undefined') return

    const viewport = scroll.parentElement
    let previousHeight = scroll.clientHeight
    previousSpace.current =
      (viewport?.clientHeight ?? previousHeight) - previousHeight
    const observer = new ResizeObserver(() => {
      const height = scroll.clientHeight
      const wasAtBottom =
        scroll.scrollHeight - scroll.scrollTop <= previousHeight + 1
      const space = (viewport?.clientHeight ?? height) - height
      if (!historyAnchor.current) {
        if (height < previousHeight && wasAtBottom) {
          stop()
          scroll.scrollTop = scroll.scrollHeight
        }
        animateShortThread(scroll, previousSpace.current - space)
      }
      previousHeight = height
      previousSpace.current = space
    })
    observer.observe(scroll)
    if (viewport) observer.observe(viewport)
    return () => observer.disconnect()
  }, [hasMessages, stop])

  useLayoutEffect(() => {
    const previous = previousScrollState.current
    previousScrollState.current = {
      length: exchangesLength,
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
        </div>
      )
    }
  )
  const shouldShowWelcomeMessage =
    !hasMessages && isNonNullable(props.welcomeMessage)

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div
        className={`${styles.pane} absolute inset-0 bg-default text-default`}
      >
        <div className="flex h-full flex-col overflow-y-auto">
          <div
            className={`relative flex min-h-8 flex-1 flex-col overflow-hidden ${hasMessages ? 'justify-end' : 'justify-center'}`}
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
              ) : props.isLoading === false ? (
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
            </div>
          </div>
          {props.queue.length > 0 && (
            <div
              className={`${styles.queue} flex max-h-[25%] shrink-0 flex-col gap-1 overflow-y-auto pt-2`}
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
          {props.isLoadingAttachments ? (
            <div className="mx-auto w-full max-w-3xl px-3 pt-2 text-xs text-2">
              Progressively loading attachments into context...
            </div>
          ) : null}
          <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-col">
            <ZookeeperConversationInput
              contexts={props.contexts}
              disabled={props.disabled || props.isLoading}
              hasPromptCompleted={props.hasPromptCompleted}
              needsReconnect={props.needsReconnect}
              onProcess={props.onProcess}
              initialMlCopilotMode={props.initialMlCopilotMode}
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
