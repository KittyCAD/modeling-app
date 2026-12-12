import type { AttachmentRef, MlCopilotServerMessage } from '@kittycad/lib'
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
import type {
  ZookeeperExchangeSnippet,
  ZookeeperSnippetProvider,
} from '@src/lib/zookeeper/registry/exchangeSnippets'
import ms from 'ms'
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  isValidElement,
  useMemo,
  useState,
} from 'react'
import toast from 'react-hot-toast'

export type ExchangeCardProps = Exchange & {
  snippetProviders?: readonly ZookeeperSnippetProvider[]
  userAvatar?: string
  isLastResponse: boolean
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
  <button
    type="button"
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
    className="pt-1 pb-1"
  >
    <CustomIcon name="clipboard" className="w-4 h-4" />
    <Tooltip
      position="right"
      hoverOnly={true}
      contentClassName="text-sm max-w-none flex items-center gap-5"
    >
      <span>Copy to clipboard</span>
    </Tooltip>
  </button>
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
    <div className="pl-9 flex flex-row justify-between">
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

export const AvatarUser = (props: { src?: string }) => {
  return (
    <div className="avatar h-7 w-7">
      {props.src ? (
        <img
          src={props.src || ''}
          className="h-7 w-7 rounded-sm"
          referrerPolicy="no-referrer"
          alt="user avatar"
        />
      ) : (
        <CustomIcon
          name="person"
          className="w-7 h-7 text-chalkboard-70 dark:text-chalkboard-40 bg-chalkboard-20 dark:bg-chalkboard-80"
        />
      )}
    </div>
  )
}

type RequestCardProps = Exchange['request'] & {
  snippetLabel?: string
  userAvatar?: ReactNode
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
  userAvatar?: ReactNode
  wfull?: true
  children: ReactNode
  dataTestId?: string
  placeholderTestId?: string
  className?: string
}) => {
  const cssRequest =
    `${props.wfull ? 'w-full ' : ''} select-text whitespace-pre-line hyphens-auto shadow-sm ${props.side === 'left' ? '' : 'border b-4'} bg-2 text-default rounded-t-md pl-4 pr-4 ${props.className} ` +
    (props.side === 'left' ? 'rounded-br-md' : 'rounded-bl-md')

  return (
    <div
      className={`flex justify-end items-end gap-2 w-full ${props.side === 'right' ? 'flex-row' : 'flex-row-reverse'}`}
      data-testid={props.dataTestId}
    >
      <div className="flex flex-col items-end gap-2 w-full">
        <div style={{ wordBreak: 'break-word' }} className={cssRequest}>
          {hasVisibleChildren(props.children) ? (
            props.children
          ) : (
            <PlaceholderLine data-testid={props.placeholderTestId} />
          )}
        </div>
      </div>
      {props.userAvatar ? (
        <div className="w-fit-content">{props.userAvatar}</div>
      ) : null}
    </div>
  )
}

function MessageSnippet({ label, text }: { label: string; text: string }) {
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-primary">
        {label}
      </summary>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words hyphens-none text-xs text-2">
        {text}
      </pre>
    </details>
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
        userAvatar={props.userAvatar}
        dataTestId="ml-request-chat-bubble"
        className="pt-2 pb-2"
      >
        {props.snippetLabel ? (
          <MessageSnippet label={props.snippetLabel} text={props.content} />
        ) : (
          props.content
        )}
      </ChatBubble>
      {additionalFiles.length > 0 && (
        <div className="flex justify-end pr-9">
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
  snippet?: ZookeeperExchangeSnippet
  items: Exchange['responses']
  deltasAggregated: Exchange['deltasAggregated']
  isLastResponse: boolean
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
  showThinkingPlaceholder?: boolean
}

const MaybeError = (props: { maybeError?: MlCopilotServerMessageError }) =>
  props.maybeError ? (
    <div className="text-rose-400 flex flex-row gap-1 items-start">
      <CustomIcon
        name="triangleExclamation"
        className="w-4 h-4 inline valign"
      />
      <MarkdownText text={props.maybeError?.error.detail} />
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

  const completedResponse = props.snippet && getEndOfStreamResponse(props.items)
  const completedText = completedResponse
    ? completedResponse.end_of_stream.whole_response || props.deltasAggregated
    : undefined
  const responseBody = useMemo(() => {
    const label = props.snippet?.responseLabel?.(completedText)
    const text = completedText ?? props.deltasAggregated
    if (label && text)
      return <MessageSnippet key="response" label={label} text={text} />
    const markdown = props.snippet ? text : props.deltasAggregated
    return markdown ? (
      <MarkdownText
        key="response"
        text={markdown}
        className="whitespace-normal"
      />
    ) : null
  }, [props.deltasAggregated, props.snippet, completedText])

  const exportDownloadFiles = props.items.flatMap((response) =>
    'files' in response ? response.files.files.filter(isExportDownloadFile) : []
  )

  const children = [
    maybeError ? <MaybeError key="error" maybeError={maybeError} /> : null,
    responseBody,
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
        <p
          className="text-xs text-chalkboard-70 dark:text-chalkboard-30"
          data-testid="ml-response-retry-status"
        >
          {TRANSIENT_RETRY_STATUS_TEXT}
        </p>
      )}
      {infoItemsFilteredNulls.length > 0 && (
        <ChatBubble
          side={'left'}
          wfull={true}
          userAvatar={<div className="h-7 w-7 avatar bg-img-mel" />}
          dataTestId="ml-response-info-chat-bubble"
          className="py-4"
        >
          {infoItemsFilteredNulls}
        </ChatBubble>
      )}
      {shouldShowResponseBubble && (
        <ChatBubble
          side={'left'}
          wfull={true}
          userAvatar={<div className="h-7 w-7 avatar bg-img-mel" />}
          dataTestId="ml-response-chat-bubble"
          placeholderTestId="ml-response-chat-bubble-thinking"
          className="py-4"
        >
          {children}
        </ChatBubble>
      )}
      <ResponseCardToolBar responses={props.items} />
    </>
  ) : null
}

export const ExchangeCard = (props: ExchangeCardProps) => {
  let [startedAt] = useState<Date>(props.startedAt ?? new Date())
  const [updatedAt, setUpdatedAt] = useState<Date | undefined>(undefined)

  const snippet = useMemo(() => {
    if (!isMlCopilotUserRequest(props.request)) return
    for (const present of props.snippetProviders ?? []) {
      const match = present(props.request.content)
      if (match) return match
    }
  }, [props.request, props.snippetProviders])

  const [showActivity, setShowActivity] = useState(false)
  const [showFullReasoning, setShowFullReasoning] = useState(true)

  const cssCard = `flex flex-col px-4 py-2 gap-2 justify-between
    overflow-hidden text-sm
  `

  const onToggleActivity = () => {
    setShowActivity((expanded) => !expanded)
  }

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
  const durationText =
    endOfStreamResponse && (!responseStartedAt || !completedAt)
      ? 'Worked'
      : `${isEndOfStream ? 'Worked' : 'Working'} for ${elapsedLabel}`
  const activityCardClass = `rounded-md border border-chalkboard-30 p-3 text-xs text-chalkboard-70 dark:border-chalkboard-70 dark:text-chalkboard-30 ${
    isEndOfStream ? '' : 'zk-activity-card-running'
  }`

  return (
    <div className={cssCard}>
      <div className="p-7 text-chalkboard-70 text-center">
        {ms(Date.now() - startedAt.getTime(), { long: true })} ago
      </div>
      {isMlCopilotUserRequest(props.request) && (
        <RequestCard
          {...props.request}
          snippetLabel={snippet?.requestLabel}
          userAvatar={<AvatarUser src={props.userAvatar} />}
          attachmentFetches={props.attachmentFetches}
          onFetchAttachment={props.onFetchAttachment}
        />
      )}
      {hasStructuredActivity && (
        <div className="mt-2">
          {!showActivity ? (
            <button
              type="button"
              className={`${activityCardClass} w-full cursor-pointer bg-transparent text-left hover:bg-transparent`}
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
                    className="mt-2 block h-1 w-full animate-shimmer rounded-full bg-chalkboard-40 dark:bg-chalkboard-30"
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
              <span className="mt-2 flex items-center justify-between gap-2">
                <span>{durationText}</span>
                <span className="hover:underline">View activity</span>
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
                className="mt-2 flex w-full cursor-pointer items-center justify-between gap-2 border-none bg-transparent p-0 text-left hover:bg-transparent"
                aria-expanded={true}
                onClick={onToggleActivity}
              >
                <span>{durationText}</span>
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
          className="pl-8 flex flex-row items-center cursor-pointer justify-start gap-2"
          onClick={() => setShowFullReasoning((expanded) => !expanded)}
        >
          <div>
            <button className="flex justify-center items-center flex-none pt-1 pb-1">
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
        snippet={snippet}
        items={props.responses}
        deltasAggregated={props.deltasAggregated}
        isLastResponse={props.isLastResponse}
        attachmentFetches={props.attachmentFetches}
        onFetchAttachment={props.onFetchAttachment}
        showThinkingPlaceholder={!hasStructuredActivity}
      />
    </div>
  )
}
