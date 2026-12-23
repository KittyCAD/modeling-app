import { SimulationCard } from '@src/lib/zookeeper/simulation/SimulationCard'
import { simulationRuns } from '@src/lib/zookeeper/simulation/run'
import type { AttachmentRef, MlCopilotServerMessage } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { MarkdownText } from '@src/components/MarkdownText'
import { PlaceholderLine } from '@src/components/PlaceholderLine'
import {
  ExportDownloadFiles,
  isExportDownloadFile,
  Thinking,
} from '@src/components/Thinking'
import Tooltip from '@src/components/Tooltip'
import { isImageMimetype } from '@src/lib/mimeTypes'
import { isArray } from '@src/lib/utils'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
import {
  legacyAttachmentWarningText,
  parseZookeeperActivity,
} from '@src/lib/zookeeper/activityMessages'
import {
  type Exchange,
  getZookeeperAttachmentKey,
  isMlCopilotUserRequest,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import ms from 'ms'
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  isValidElement,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import styles from './ExchangeCard.module.css'

export type ExchangeCardProps = Exchange & {
  replyActions?: ReactNode
  isLastResponse: boolean
  onBeforeActivityToggle?: () => (() => void) | undefined
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
}

type MlCopilotServerMessageError = Extract<
  MlCopilotServerMessage,
  { error: unknown }
>

type MlCopilotServerMessageEndOfStream = Extract<
  MlCopilotServerMessage,
  { end_of_stream: unknown }
>

const TRANSIENT_RETRY_STATUS_TEXT =
  'Temporary connection issue. Retrying automatically…'
const MANUAL_EDITS_INFO_TEXT =
  'Manual edits detected since the last Zookeeper state.'

const NON_TERMINAL_INFO_TEXTS = [
  MANUAL_EDITS_INFO_TEXT,
  TRANSIENT_RETRY_STATUS_TEXT,
]

const getEndOfStreamResponse = (
  responses?: MlCopilotServerMessage[]
): MlCopilotServerMessageEndOfStream | undefined =>
  responses?.findLast(
    (response): response is MlCopilotServerMessageEndOfStream =>
      'end_of_stream' in response
  )

const isNonTerminalInfoResponse = (response: MlCopilotServerMessage): boolean =>
  'info' in response &&
  NON_TERMINAL_INFO_TEXTS.some((infoText) =>
    response.info.text.startsWith(infoText)
  )

const isTransientRetryInfoResponse = (
  response: MlCopilotServerMessage
): boolean =>
  'info' in response &&
  response.info.text.startsWith(TRANSIENT_RETRY_STATUS_TEXT)

const isManualEditsInfoResponse = (response: MlCopilotServerMessage): boolean =>
  'info' in response && response.info.text.startsWith(MANUAL_EDITS_INFO_TEXT)

const isExchangeComplete = (responses?: MlCopilotServerMessage[]): boolean =>
  responses?.some(
    (response) =>
      'end_of_stream' in response ||
      'error' in response ||
      ('info' in response && !isNonTerminalInfoResponse(response))
  ) ?? false

export interface IButtonCopyProps {
  content: string
}

export const ButtonCopy = (props: IButtonCopyProps) => (
  <ActionButton
    Element="button"
    type="button"
    variant="ghost"
    size="sm"
    iconOnly
    data-zookeeper-copy=""
    aria-label="Copy to clipboard"
    onClick={() => {
      if (!props.content) {
        return
      }
      navigator.clipboard.writeText(props.content).then(
        () => {
          toast.success('Copied response to clipboard.')
        },
        () => {
          toast.error('Failed to copy response to clipboard.')
        }
      )
    }}
  >
    <CustomIcon name="clipboard" className="w-4 h-4" />
    <Tooltip
      position="right"
      hoverOnly={true}
      contentClassName="text-sm max-w-none flex items-center gap-5"
    >
      <span>Copy to clipboard</span>
    </Tooltip>
  </ActionButton>
)

const ResponseCardToolBar = (props: {
  responses?: MlCopilotServerMessage[]
}) => {
  const isEndOfStream = isExchangeComplete(props.responses)

  let contentForClipboard: string | undefined = ''

  if (isEndOfStream) {
    contentForClipboard = getEndOfStreamResponse(props.responses)?.end_of_stream
      .whole_response
  }

  return (
    <div className="flex">
      {isEndOfStream ? (
        <ButtonCopy content={contentForClipboard ?? ''} />
      ) : (
        <div></div>
      )}
    </div>
  )
}

export const ExchangeCardStatus = (props: {
  responses?: MlCopilotServerMessage[]
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
  onlyShowImmediateThought: boolean
  isDone?: boolean
  reasonedForMs?: number
  activityNotice?: ReactElement
}) => {
  const isEndOfStream = isExchangeComplete(props.responses)
  const thinker = (
    <Thinking
      thoughts={props.responses}
      isDone={props.isDone ?? isEndOfStream}
      attachmentFetches={props.attachmentFetches}
      onFetchAttachment={props.onFetchAttachment}
      onlyShowImmediateThought={props.onlyShowImmediateThought}
      activityNotice={props.activityNotice}
    />
  )

  return props.onlyShowImmediateThought ? (
    <div className="text-sm text-chalkboard-70">
      {!isEndOfStream && thinker}
    </div>
  ) : (
    <div className="relative">
      {thinker}
      {props.reasonedForMs !== undefined && (
        <div className="text-chalkboard-70 p-2 pb-0">
          {props.reasonedForMs ? (
            <>Reasoned for {ms(props.reasonedForMs, { long: true })}</>
          ) : null}
        </div>
      )}
    </div>
  )
}

type RequestCardProps = Exchange['request'] & {
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
}

const MAX_VISIBLE_ATTACHMENTS = 2

const hasVisibleChildren = (children: ReactNode) =>
  (isArray(children) && children.length > 0) ||
  (typeof children === 'string' && children !== '') ||
  isValidElement(children)

export const ChatBubble = (props: {
  side: 'left' | 'right'
  wfull?: true
  plain?: boolean
  children: ReactNode
  dataTestId?: string
  placeholderTestId?: string
  className?: string
}) => {
  const surface = props.plain
    ? ''
    : props.side === 'right'
      ? 'rounded-[0.625rem] bg-3/60 px-3'
      : 'rounded-t-md rounded-br-md bg-2 px-4'
  const width = props.side === 'right' ? 'max-w-[min(85%,30rem)]' : 'max-w-full'
  const cssRequest = `${props.wfull ? 'w-full' : ''} min-w-0 ${width} select-text whitespace-pre-line hyphens-auto text-default ${surface} ${props.className ?? ''}`

  return (
    <div
      className={`flex w-full ${props.side === 'right' ? 'justify-end' : ''}`}
      data-testid={props.dataTestId}
    >
      <div style={{ wordBreak: 'break-word' }} className={cssRequest}>
        {hasVisibleChildren(props.children) ? (
          props.children
        ) : (
          <PlaceholderLine data-testid={props.placeholderTestId} />
        )}
      </div>
    </div>
  )
}

export const RequestCard = (props: RequestCardProps) => {
  const [showAllAttachments, setShowAllAttachments] = useState(false)

  if (!isMlCopilotUserRequest(props)) {
    return null
  }

  const additionalFiles = props.additional_files ?? []
  const hasHiddenAttachments = additionalFiles.length > MAX_VISIBLE_ATTACHMENTS
  const visibleAttachments = showAllAttachments
    ? additionalFiles
    : additionalFiles.slice(0, MAX_VISIBLE_ATTACHMENTS)

  return (
    <>
      <ChatBubble
        side={'right'}
        dataTestId="ml-request-chat-bubble"
        className="py-1.5 leading-5"
      >
        {props.content}
      </ChatBubble>
      {additionalFiles.length > 0 && (
        <div className="flex justify-end">
          <div
            className="flex flex-col items-end gap-1"
            data-testid="ml-request-chat-bubble-attachments"
          >
            <div className="w-full text-right text-xs font-medium text-chalkboard-70 dark:text-chalkboard-40">
              Attachments
            </div>
            {visibleAttachments.map((file, index) => {
              const isImage = isImageMimetype(file.mimetype)
              const attachmentRef = file.attachment_ref
              const fetchState = attachmentRef
                ? props.attachmentFetches?.[
                    getZookeeperAttachmentKey(attachmentRef)
                  ]
                : undefined
              const contents = (
                <>
                  <ZookeeperAttachmentPreview
                    file={
                      fetchState?.status === 'loaded' ? fetchState.file : file
                    }
                  />
                  {fetchState?.status === 'loading' && (
                    <span
                      className={
                        isImage
                          ? 'sr-only'
                          : 'text-chalkboard-70 dark:text-chalkboard-40'
                      }
                    >
                      Loading…
                    </span>
                  )}
                  {fetchState?.status === 'loaded' && !isImage && (
                    <span className="text-chalkboard-70 dark:text-chalkboard-40">
                      Loaded
                    </span>
                  )}
                </>
              )
              const className = `relative m-0 flex items-center gap-1 rounded-sm border border-chalkboard-30 dark:border-chalkboard-70 text-xs ${isImage ? 'p-0' : 'px-2 py-1'}`

              return (
                <ZookeeperAttachment
                  key={`${file.name}-${index}`}
                  file={file}
                  className={className}
                  fetchState={fetchState}
                  onFetch={
                    attachmentRef && props.onFetchAttachment
                      ? () => props.onFetchAttachment?.(attachmentRef)
                      : undefined
                  }
                >
                  {contents}
                </ZookeeperAttachment>
              )
            })}
            {hasHiddenAttachments && (
              <button
                type="button"
                onClick={() => setShowAllAttachments(!showAllAttachments)}
                className="pt-1 pb-1 text-xs"
                aria-expanded={showAllAttachments}
              >
                {showAllAttachments ? '- collapse' : '+ more'}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )
}

type ResponsesCardProp = {
  replyActions?: ReactNode
  items: Exchange['responses']
  deltasAggregated: Exchange['deltasAggregated']
  isLastResponse: boolean
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
  showThinkingPlaceholder?: boolean
}

const MaybeError = (props: { maybeError?: MlCopilotServerMessageError }) =>
  props.maybeError ? (
    <div className={`${areaNotice.inlineError} flex items-start gap-1.5`}>
      <CustomIcon
        name="triangleExclamation"
        className="mt-0.5 h-4 w-4 shrink-0"
      />
      <MarkdownText
        className="min-w-0 whitespace-normal"
        text={props.maybeError.error.detail}
      />
    </div>
  ) : null

// This can be used to show `delta` or `tool_output`
export const ResponsesCard = (props: ResponsesCardProp) => {
  const hasTransientRetry = props.items.some((response) =>
    isTransientRetryInfoResponse(response)
  )

  const infoItems = props.items.map(
    (response: MlCopilotServerMessage, index: number) => {
      // This is INTENTIONALLY left here for documentation.
      // We aggregate `delta` responses into `Exchange.responseAggregated`
      // as an optimization. Originally we'd have 1000s of React components,
      // causing problems like slowness and exceeding stack depth.
      // if ('delta' in response) {
      //   return response.delta.delta
      // }
      if ('info' in response && !isNonTerminalInfoResponse(response)) {
        return <span key={index}>{response.info.text}</span>
      }
      return null
    }
  )

  const infoItemsFilteredNulls = infoItems.filter(
    (x: ReactNode | null) => x !== null
  )

  const maybeError = props.items.filter((r) => 'error' in r)[0]
  const isComplete = isExchangeComplete(props.items)

  const deltasAggregatedMarkdown = useMemo(() => {
    return props.deltasAggregated !== '' ? (
      <MarkdownText
        key="response"
        text={props.deltasAggregated}
        className="max-w-full whitespace-normal leading-normal [&_p+p]:mt-2.5 [&_pre]:rounded-md"
      />
    ) : null
  }, [props.deltasAggregated])

  const { runs, other } = simulationRuns(props.items)
  const exportDownloadFiles = other.filter(isExportDownloadFile)

  const children = [
    maybeError ? <MaybeError key="error" maybeError={maybeError} /> : null,
    props.deltasAggregated === maybeError?.error.detail
      ? null
      : deltasAggregatedMarkdown,
    ...runs.map((run) => (
      <SimulationCard
        key={run.directory ?? run.job}
        run={run}
        attachmentFetches={props.attachmentFetches}
        onFetchAttachment={props.onFetchAttachment}
      />
    )),
    exportDownloadFiles.length > 0 ? (
      <ExportDownloadFiles
        key="downloads"
        files={exportDownloadFiles}
        attachmentFetches={props.attachmentFetches}
        onFetchAttachment={props.onFetchAttachment}
      />
    ) : null,
  ].filter((x: ReactNode) => x !== null)

  const shouldShowResponseBubble =
    hasVisibleChildren(children) ||
    (props.isLastResponse &&
      !isComplete &&
      props.showThinkingPlaceholder !== false)

  return hasTransientRetry ||
    infoItemsFilteredNulls.length > 0 ||
    shouldShowResponseBubble ||
    (props.isLastResponse && props.showThinkingPlaceholder === false) ? (
    <>
      {hasTransientRetry && (
        <p className="text-xs text-2" data-testid="ml-response-retry-status">
          {TRANSIENT_RETRY_STATUS_TEXT}
        </p>
      )}
      {infoItemsFilteredNulls.length > 0 && (
        <ChatBubble
          side={'left'}
          wfull={true}
          plain
          dataTestId="ml-response-info-chat-bubble"
        >
          {infoItemsFilteredNulls}
        </ChatBubble>
      )}
      {shouldShowResponseBubble && (
        <ChatBubble
          side={'left'}
          wfull={true}
          plain
          dataTestId="ml-response-chat-bubble"
          placeholderTestId="ml-response-chat-bubble-thinking"
        >
          {children}
        </ChatBubble>
      )}
      {props.replyActions}
      <ResponseCardToolBar responses={props.items} />
    </>
  ) : null
}

export const ExchangeCard = (props: ExchangeCardProps) => {
  let [startedAt] = useState<Date>(props.startedAt ?? new Date())
  const [updatedAt, setUpdatedAt] = useState<Date | undefined>(undefined)

  const [showActivity, setShowActivity] = useState(false)
  const [showFullReasoning, setShowFullReasoning] = useState(true)

  const userRequest = isMlCopilotUserRequest(props.request)
    ? props.request
    : undefined

  const restoreScroll = useRef<(() => void) | undefined>(undefined)
  const onToggleActivity = () => {
    restoreScroll.current = props.onBeforeActivityToggle?.()
    setShowActivity((expanded) => !expanded)
  }

  useLayoutEffect(() => {
    restoreScroll.current?.()
    restoreScroll.current = undefined
  }, [showActivity])

  useEffect(() => {
    setUpdatedAt(new Date())
  }, [props.responses.length])

  const isEndOfStream = isExchangeComplete(props.responses)

  useEffect(() => {
    if (isEndOfStream) return
    const id = setInterval(() => {
      setUpdatedAt(new Date())
    }, 1000)
    return () => {
      clearInterval(id)
    }
  }, [isEndOfStream])

  const endOfStreamResponse = getEndOfStreamResponse(props.responses)
  const responseStartedAt = endOfStreamResponse?.end_of_stream.started_at
  if (responseStartedAt) {
    startedAt = new Date(responseStartedAt)
  }
  const completedAt = endOfStreamResponse?.end_of_stream.completed_at
  const elapsedMs = Math.max(
    0,
    (completedAt
      ? new Date(completedAt)
      : (updatedAt ?? new Date())
    ).getTime() - startedAt.getTime()
  )
  const elapsedSeconds = Math.floor(elapsedMs / 1000)
  const elapsedLabel = `${elapsedSeconds >= 60 ? `${Math.floor(elapsedSeconds / 60)}m ` : ''}${elapsedSeconds % 60}s`

  useEffect(() => {
    if (isEndOfStream) {
      setShowActivity(false)
      setShowFullReasoning(false)
    }
  }, [isEndOfStream])

  const manualEditsDetected = props.responses.some(isManualEditsInfoResponse)
  const hasStructuredActivity = props.responses.some(
    (response) => parseZookeeperActivity(response) !== undefined
  )
  const hasReasoningContent =
    !hasStructuredActivity &&
    props.responses.some(
      (response) =>
        'reasoning' in response ||
        ('files' in response &&
          response.files.files.some((file) => !isExportDownloadFile(file)))
    )
  const legacyReasoningDone =
    hasReasoningContent &&
    props.responses.some((response) => 'delta' in response)
  const legacyElapsedMs =
    isEndOfStream && (!responseStartedAt || !completedAt) ? 0 : elapsedMs
  let latestCommentary: string | undefined
  let latestToolLabel: string | undefined
  for (let index = props.responses.length - 1; index >= 0; index--) {
    const activity = parseZookeeperActivity(props.responses[index])
    if (activity?.kind === 'commentary' && activity.text.trim() !== '') {
      latestCommentary = activity.text
      break
    }
    if (activity?.kind === 'tool' && latestToolLabel === undefined) {
      latestToolLabel = activity.label || activity.name.replaceAll('_', ' ')
    }
  }
  let latestWarning: string | undefined
  for (let index = props.responses.length - 1; index >= 0; index--) {
    const response = props.responses[index]
    const activity = parseZookeeperActivity(response)
    latestWarning =
      activity?.kind === 'warning'
        ? activity.text
        : legacyAttachmentWarningText(response)
    if (latestWarning !== undefined) break
  }
  const progressStatus = latestCommentary ?? 'Working…'
  const duration =
    endOfStreamResponse && (!responseStartedAt || !completedAt) ? (
      'Worked'
    ) : isEndOfStream ? (
      <>
        <span className={styles.durationDetail}>Worked for </span>
        {elapsedLabel}
      </>
    ) : (
      <>
        Working
        <span className={styles.durationDetail}> for {elapsedLabel}</span>
      </>
    )
  const activityCardClass = `rounded-md bg-2 px-3 py-2 text-xs text-2 ${
    isEndOfStream ? 'border-0' : 'border !border-bg-2 zk-activity-card-running'
  }`
  const compactActivity =
    hasStructuredActivity &&
    !!endOfStreamResponse &&
    !showActivity &&
    !latestWarning

  const reply = (
    <div
      data-zookeeper-reply
      className="flex min-w-0 flex-col gap-2 empty:hidden"
    >
      {hasStructuredActivity && (
        <div className={compactActivity ? undefined : 'mb-2'}>
          {!showActivity ? (
            <button
              type="button"
              className={`group/activity m-0 w-full cursor-pointer text-left focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                compactActivity
                  ? 'rounded-md border-0 bg-transparent px-0 py-2 text-xs text-2 hover:bg-transparent'
                  : `${activityCardClass} hover:bg-2`
              }`}
              data-testid="zookeeper-activity-card"
              aria-expanded={false}
              onClick={onToggleActivity}
            >
              {!isEndOfStream && (
                <>
                  <span className="line-clamp-2 text-center font-medium">
                    {progressStatus}
                  </span>
                  {latestToolLabel && (
                    <span
                      className="mt-1 block truncate text-center text-[11px] text-chalkboard-60 dark:text-chalkboard-40"
                      title={latestToolLabel}
                    >
                      {latestToolLabel}
                    </span>
                  )}
                  <span
                    aria-hidden="true"
                    className="mt-2 block h-1 w-full zk-activity-pulse rounded-full bg-chalkboard-40 dark:bg-chalkboard-30"
                  />
                </>
              )}
              {latestWarning && (
                <span className="mt-2 flex items-start gap-2 rounded bg-chalkboard-20 px-2 py-1.5 text-chalkboard-70 dark:bg-chalkboard-80 dark:text-chalkboard-30">
                  <CustomIcon
                    name="triangleExclamation"
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>{latestWarning}</span>
                </span>
              )}
              <span
                className={`${styles.activityRow} [&:not(:first-child)]:mt-2 ${compactActivity ? 'justify-start' : 'justify-between'}`}
              >
                <span>{duration}</span>
                {compactActivity && <span aria-hidden="true">·</span>}
                <span
                  className={
                    compactActivity
                      ? 'font-medium text-default/80 underline-offset-2 group-hover/activity:underline'
                      : 'hover:underline'
                  }
                >
                  View activity
                </span>
              </span>
            </button>
          ) : (
            <div
              className={activityCardClass}
              data-testid="zookeeper-activity-card"
            >
              <ExchangeCardStatus
                responses={props.responses}
                attachmentFetches={props.attachmentFetches}
                onFetchAttachment={props.onFetchAttachment}
                onlyShowImmediateThought={false}
                activityNotice={
                  manualEditsDetected ? (
                    <div
                      key="manual-edit-notice"
                      data-testid="zookeeper-manual-edit-notice"
                      className="my-2 flex items-start gap-2 rounded bg-chalkboard-20 px-2 py-1.5 text-chalkboard-70 dark:bg-chalkboard-80 dark:text-chalkboard-30"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] leading-none"
                      >
                        i
                      </span>
                      <span>
                        Project files changed since Zookeeper last ran. Using
                        the current files.
                      </span>
                    </div>
                  ) : undefined
                }
              />
              <button
                type="button"
                className={`${styles.activityRow} mt-2 w-full cursor-pointer justify-between border-none bg-transparent p-0 text-left hover:bg-transparent`}
                aria-expanded={true}
                onClick={onToggleActivity}
              >
                <span>{duration}</span>
                <span className="hover:underline">Hide activity</span>
              </button>
            </div>
          )}
        </div>
      )}
      {showFullReasoning && hasReasoningContent && (
        <div>
          <ExchangeCardStatus
            responses={props.responses}
            attachmentFetches={props.attachmentFetches}
            onFetchAttachment={props.onFetchAttachment}
            onlyShowImmediateThought={false}
            isDone={legacyReasoningDone}
            reasonedForMs={updatedAt && legacyElapsedMs}
          />
        </div>
      )}
      {hasReasoningContent && (
        <div
          tabIndex={0}
          role="button"
          className="mb-2 flex cursor-pointer items-center gap-2 rounded-md bg-2 px-3 py-2 text-2"
          onClick={() => setShowFullReasoning((expanded) => !expanded)}
        >
          <div>
            <button className="m-0 flex flex-none items-center justify-center border-0 bg-transparent p-0 hover:bg-transparent">
              {showFullReasoning ? (
                <>
                  Collapse <CustomIcon name="collapse" className="w-5 h-5" />
                </>
              ) : (
                <>See reasoning</>
              )}
            </button>
          </div>
          {props.isLastResponse && (
            <ExchangeCardStatus
              responses={props.responses}
              attachmentFetches={props.attachmentFetches}
              onFetchAttachment={props.onFetchAttachment}
              onlyShowImmediateThought={true}
              isDone={legacyReasoningDone}
            />
          )}
        </div>
      )}
      <ResponsesCard
        replyActions={props.replyActions}
        items={props.responses}
        deltasAggregated={props.deltasAggregated}
        isLastResponse={props.isLastResponse}
        attachmentFetches={props.attachmentFetches}
        onFetchAttachment={props.onFetchAttachment}
        showThinkingPlaceholder={!hasStructuredActivity}
      />
    </div>
  )

  return (
    <div
      className={`flex min-w-0 flex-col py-2 text-sm ${compactActivity ? 'gap-2' : 'gap-6'}`}
    >
      <div data-zookeeper-request className="flex min-w-0 flex-col gap-2">
        <div
          className={`text-xs text-2 ${userRequest ? 'text-right' : 'py-1 text-center'}`}
        >
          {ms(Date.now() - startedAt.getTime(), { long: true })} ago
        </div>
        {userRequest && (
          <RequestCard
            {...userRequest}
            attachmentFetches={props.attachmentFetches}
            onFetchAttachment={props.onFetchAttachment}
          />
        )}
      </div>
      {reply}
    </div>
  )
}
