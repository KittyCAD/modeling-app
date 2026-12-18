import ms from 'ms'

import type {
  AttachmentRef,
  MlCopilotFile,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import type { PlanStep } from '@kittycad/lib'
import { CustomIcon } from '@src/components/CustomIcon'
import { MarkdownText } from '@src/components/MarkdownText'
import { PlaceholderLine } from '@src/components/PlaceholderLine'
import { isImageMimetype } from '@src/lib/mimeTypes'
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentImage } from '@src/lib/zookeeper/components/ZookeeperAttachmentImage'
import {
  type ReactNode,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  getZookeeperAttachmentKey,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  collectActivityItems,
  legacyAttachmentWarningText,
  parseZookeeperActivity,
  type ActivityItem,
  type ZookeeperActivity,
} from '@src/lib/zookeeper/activityMessages'

interface IRowCollapse {
  fn: () => void
  keyIndex: number
}

const REPLAY_ATTACHMENT_ERROR_KEY = 'zoo_replay_error'
const REPLAY_ATTACHMENT_UNAVAILABLE = 'attachment_unavailable'

export const Generic = (props: { content: string }) => {
  return <div>{props.content}</div>
}

export const KclCodeExamples = (props: {
  content: string
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader icon={<CustomIcon name="file" className="w-6 h-6" />}>
          KCL Sample
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <pre className="overflow-x-auto">{props.content}</pre>
      </ThoughtContent>
    </ThoughtContainer>
  )
}

export enum EGeneratedKclCode {
  Created = 'Created',
  Updated = 'Updated',
  Deleted = 'Deleted',
}

export const GeneratedKclCode = (props: {
  operation: EGeneratedKclCode
  code: string | undefined
  filename: string | undefined
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
  /** Noun describing what was operated on. Defaults to 'KCL Code'. */
  label?: string
}) => {
  const label = props.label ?? 'KCL Code'
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader icon={<CustomIcon name="code" className="w-6 h-6" />}>
          {`${props.operation} ${label}${props.filename ? ` (${props.filename})` : ''}`}
        </ThoughtHeader>
      }
    >
      {props.code && (
        <ThoughtContent
          keyIndex={props.keyIndex}
          setAnyRowCollapse={props.setAnyRowCollapse}
        >
          <pre className="overflow-x-auto">{props.code}</pre>
        </ThoughtContent>
      )}
    </ThoughtContainer>
  )
}

export const ErroneousThing = (props: {
  content: string
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader
          icon={<CustomIcon name="triangleExclamation" className="w-6 h-6" />}
        >
          Error detected
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <pre className="overflow-x-auto">{props.content}</pre>
      </ThoughtContent>
    </ThoughtContainer>
  )
}

export const KclDocs = (props: {
  content: string
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader
          icon={<CustomIcon name="folderOpen" className="w-6 h-6" />}
        >
          Documentation
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <MarkdownText text={props.content} />
      </ThoughtContent>
    </ThoughtContainer>
  )
}

export const FeatureTreeOutline = (props: {
  content: string
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader
          icon={<CustomIcon name="fileExplorer" className="w-6 h-6" />}
        >
          Feature tree outline
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <MarkdownText text={props.content} />
      </ThoughtContent>
    </ThoughtContainer>
  )
}

export const DesignPlan = (props: {
  steps: PlanStep[]
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader
          icon={<CustomIcon name="fileExplorer" className="w-6 h-6" />}
        >
          Design Plan
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <ul>
          {props.steps.map((step: PlanStep) => (
            <li>
              {step.filepath_to_edit}: {step.edit_instructions}
            </li>
          ))}
        </ul>
      </ThoughtContent>
    </ThoughtContainer>
  )
}

export const ThoughtFor = (props: { start: number }) => {
  return <div>Worked for {ms(props.start - Date.now(), { long: true })}</div>
}

export const ThoughtHeader = (props: {
  icon: ReactNode
  children?: ReactNode
}) => {
  return (
    <div className="flex flex-row gap-2 text-2 font-bold items-center">
      <div className="flex justify-center items-center">{props.icon}</div>
      <div className="w-full">{props.children}</div>
    </div>
  )
}

const HEIGHT_LINE_MAX_CONTENT = 4

export const ThoughtContent = (props: {
  children?: ReactNode
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  const [needsExpansion, setNeedsExpansion] = useState<boolean>(false)
  const [isExpanded, setIsExpanded] = useState<boolean>(false)
  const refDivChildren = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (refDivChildren.current === null) {
      return
    }
    const bb = refDivChildren.current.getBoundingClientRect()
    const style = getComputedStyle(refDivChildren.current)
    if (bb.height > parseFloat(style.lineHeight) * HEIGHT_LINE_MAX_CONTENT) {
      setNeedsExpansion(true)
    }
  }, [])

  return (
    props.children && (
      <div className="pt-4 pb-4 border-l pl-5 ml-3 b-3">
        <div
          className="overflow-hidden"
          style={{
            maxHeight: isExpanded ? '' : HEIGHT_LINE_MAX_CONTENT + 'lh',
          }}
        >
          <div ref={refDivChildren}>{props.children}</div>
        </div>
        {needsExpansion && (
          <ThoughtExpand
            onClick={() => {
              setIsExpanded(!isExpanded)
              props.setAnyRowCollapse((state) => {
                let copied = [...state]
                if (isExpanded) {
                  copied = copied.filter(
                    (row) => row.keyIndex !== props.keyIndex
                  )
                } else {
                  copied.push({
                    fn: () => {
                      setIsExpanded(false)
                    },
                    keyIndex: props.keyIndex,
                  })
                }
                return copied
              })
            }}
            isExpanded={isExpanded}
          />
        )}
      </div>
    )
  )
}

export const ThoughtExpand = (props: {
  isExpanded: boolean
  onClick: () => void
}) => {
  return (
    <div className="flex flex-row items-center">
      <div className="flex flex-row items-center w-full pt-4">
        <div className="mr-2 w-full border-b b-3 border-dashed"></div>
        <div
          className="mr-1 flex flex-row items-center cursor-pointer text-2"
          role="feed"
          onClick={() => props.onClick()}
        >
          {props.isExpanded ? (
            <>
              <CustomIcon name="collapse" className="w-6 h-6" />
              <span>Collapse</span>
            </>
          ) : (
            <>
              <CustomIcon name="plus" className="w-6 h-6" />
              <span>Expand</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export const Spacer = (props: {
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContent
      keyIndex={props.keyIndex}
      setAnyRowCollapse={props.setAnyRowCollapse}
    >
      <div></div>
    </ThoughtContent>
  )
}

export const Text = (props: { content: string }) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader
          icon={<CustomIcon name="ellipse1" className="w-6 h-6" />}
        >
          <Generic content={props.content} />
        </ThoughtHeader>
      }
    ></ThoughtContainer>
  )
}

export const NothingInParticular = (props: {
  content: string
  setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
  keyIndex: number
}) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader icon={<CustomIcon name="brain" className="w-6 h-6" />}>
          <span>Thinking</span>
        </ThoughtHeader>
      }
    >
      <ThoughtContent
        keyIndex={props.keyIndex}
        setAnyRowCollapse={props.setAnyRowCollapse}
      >
        <MarkdownText text={props.content} />
      </ThoughtContent>
    </ThoughtContainer>
  )
}

const ToolActivityRow = (props: {
  tool: Extract<ZookeeperActivity, { kind: 'tool' }>
  isDone: boolean
}) => {
  const fallbackLabel = props.tool.name.replaceAll('_', ' ')
  const label =
    props.tool.label ??
    fallbackLabel.charAt(0).toUpperCase() + fallbackLabel.slice(1)
  const icon = props.tool.name.includes('search')
    ? 'search'
    : props.tool.name.includes('file')
      ? 'file'
      : 'gear'
  const status =
    props.tool.status === 'started'
      ? props.isDone
        ? ' · Stopped'
        : ' · Running'
      : props.tool.ok === false
        ? ' · Failed'
        : ''

  return (
    <div className="flex items-center gap-2 py-1 text-chalkboard-70 dark:text-chalkboard-30">
      <span aria-hidden="true">
        <CustomIcon name={icon} className="h-4 w-4 shrink-0" />
      </span>
      <span className="min-w-0 truncate">
        {label}
        {status}
      </span>
    </div>
  )
}

type ActionItem = Exclude<ActivityItem, { kind: 'commentary' | 'warning' }>
type ActivitySection =
  | Extract<ActivityItem, { kind: 'commentary' | 'warning' }>
  | { kind: 'actions'; items: ActionItem[]; startIndex: number }

const groupActivityItems = (items: ActivityItem[]): ActivitySection[] => {
  const sections: ActivitySection[] = []
  items.forEach((item, index) => {
    if (item.kind === 'commentary' || item.kind === 'warning') {
      sections.push(item)
      return
    }
    const last = sections.at(-1)
    if (last?.kind === 'actions') {
      last.items.push(item)
    } else {
      sections.push({ kind: 'actions', items: [item], startIndex: index })
    }
  })
  return sections
}

const actionLabel = (item: ActionItem): string => {
  if (item.kind === 'legacy') {
    if ('files' in item.message) return 'Viewed files'
    if (!('reasoning' in item.message)) return 'Viewed activity'
    const type = item.message.reasoning.type
    if (type.endsWith('_file') || type === 'generated_kcl_code')
      return 'Edited files'
    if (type === 'kcl_docs') return 'Read documentation'
    if (type === 'kcl_code_error') return 'KCL error'
    return 'Viewed project details'
  }
  const name = item.name.toLowerCase()
  if (name === 'activate_skill') return 'Activated skills'
  if (name === 'read_user_selections') return 'Read user selections'
  if (name === 'retrieve_kcl_code_examples') return 'Read KCL examples'
  if (name === 'search_knowledge') return 'Searched knowledge'
  if (name.includes('web_search')) return 'Searched the web'
  if (name.includes('search')) return 'Searched'
  if (name.startsWith('read_')) return 'Read files'
  if (name === 'list_user_files') return 'Listed project files'
  if (name.startsWith('list_')) return 'Listed files'
  if (
    name.startsWith('write_') ||
    name.startsWith('edit_') ||
    name.startsWith('delete_')
  )
    return 'Edited files'
  if (
    name.startsWith('execute_') ||
    name.startsWith('format_') ||
    name.startsWith('lint_')
  )
    return 'Ran project checks'
  return `Used ${item.name.replaceAll('_', ' ')}`
}

const ActionGroup = (props: {
  items: ActionItem[]
  isDone: boolean
  children: ReactNode
}) => {
  const [isOpen, setIsOpen] = useState(true)

  if (props.items.length === 1 && props.items[0].kind === 'tool') {
    return <>{props.children}</>
  }

  const skillCount = props.items.filter(
    (item) => item.kind === 'tool' && item.name === 'activate_skill'
  ).length
  const labels = [...new Set(props.items.map(actionLabel))].map((label) =>
    label === 'Activated skills'
      ? `Activated ${skillCount} ${skillCount === 1 ? 'skill' : 'skills'}`
      : label
  )
  const summary = labels
    .slice(0, 3)
    .map((label, index) =>
      index === 0 ? label : label[0].toLowerCase() + label.slice(1)
    )
    .join(', ')
  const outcome = props.items.some(
    (item) => item.kind === 'tool' && item.ok === false
  )
    ? ' · Failed'
    : props.isDone &&
        props.items.some(
          (item) => item.kind === 'tool' && item.status === 'started'
        )
      ? ' · Stopped'
      : ''

  return (
    <details
      className="group/actions py-1"
      open={isOpen}
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 text-chalkboard-70 dark:text-chalkboard-30 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true">
          <CustomIcon name="gear" className="h-4 w-4 shrink-0" />
        </span>
        <span className="min-w-0 truncate">
          {summary}
          {labels.length > 3 ? ', ...' : ''}
          {outcome}
        </span>
        <span aria-hidden="true" className="ml-auto">
          <CustomIcon
            name="caretDown"
            className="h-4 w-4 shrink-0 opacity-60 transition-transform duration-100 group-open/actions:rotate-180"
          />
        </span>
      </summary>
      <div className="pl-6 pt-1">{props.children}</div>
    </details>
  )
}

export const End = () => {
  return (
    <ThoughtContainer>
      <ThoughtHeader icon={<CustomIcon name="ellipse1" className="w-6 h-6" />}>
        End
      </ThoughtHeader>
    </ThoughtContainer>
  )
}

export const ThoughtContainer = (props: {
  heading?: ReactNode
  children?: ReactNode
}) => {
  return (
    <div className="flex flex-col">
      {props.heading}
      {props.children}
    </div>
  )
}

/**
 * Convert a byte array to a data URL for displaying images/files
 */
const bytesToDataUrl = (data: number[], mimetype: string): string => {
  const uint8Array = new Uint8Array(data)
  const blob = new Blob([uint8Array], { type: mimetype })
  return URL.createObjectURL(blob)
}

export const isExportDownloadFile = (file: MlCopilotFile): boolean => {
  return file.metadata?.export_format !== undefined
}

/**
 * If attachment is unavailable, backend api sends an empty file placeholder
 * with an error label in the metadata as "zoo_replay_error: attachment_unavailable"
 */
const isReplayAttachmentUnavailable = (file: MlCopilotFile): boolean => {
  return (
    file.metadata?.[REPLAY_ATTACHMENT_ERROR_KEY] ===
    REPLAY_ATTACHMENT_UNAVAILABLE
  )
}

/**
 * Component for displaying an empty attachment, which is what backend returns
 * when an attachment is unavailable
 */
const UnavailableFileItem = (props: { file: MlCopilotFile }) => {
  return (
    <div
      role="status"
      className="flex w-full flex-row items-center gap-2 rounded p-2 text-left text-chalkboard-70 dark:text-chalkboard-40"
      aria-label={`${props.file.name}: Attachment unavailable`}
    >
      <CustomIcon
        name="triangleExclamation"
        className="h-5 w-5 flex-shrink-0"
      />
      <span className="min-w-0 flex-1 truncate text-sm">{props.file.name}</span>
      <span className="flex-shrink-0 text-xs">Attachment unavailable</span>
    </div>
  )
}

type AttachmentFetchProps = {
  attachmentFetches?: Record<string, ZookeeperAttachmentFetchState>
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
}

const AttachmentFetchItem = (props: {
  file: MlCopilotFile
  attachmentRef: AttachmentRef
  fetchState?: ZookeeperAttachmentFetchState
  onFetchAttachment?: (attachmentRef: AttachmentRef) => void
}) => {
  const isLoading = props.fetchState?.status === 'loading'
  const isError = props.fetchState?.status === 'error'
  const action = isLoading
    ? 'Loading attachment'
    : isError
      ? 'Retry attachment'
      : 'Load attachment'

  return (
    <button
      type="button"
      className="flex w-full flex-row items-center gap-2 rounded p-2 text-left hover:bg-chalkboard-20 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-chalkboard-90"
      aria-label={`${props.file.name}: ${action}`}
      disabled={isLoading || props.onFetchAttachment === undefined}
      onClick={() => props.onFetchAttachment?.(props.attachmentRef)}
    >
      <CustomIcon name="file" className="h-5 w-5 flex-shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm">{props.file.name}</span>
      <span className="flex-shrink-0 text-xs text-chalkboard-70 dark:text-chalkboard-40">
        {isLoading ? 'Loading…' : isError ? 'Retry' : 'Load'}
      </span>
    </button>
  )
}

/**
 * Component for displaying an image file with error handling
 */
const ImageFileItem = (props: {
  file: MlCopilotFile
  url: string | undefined
  onDownload: (url: string, filename: string) => void
}) => {
  const [imageError, setImageError] = useState(false)

  if (!props.url || imageError) {
    // Fallback to file icon if image fails to load
    return (
      <button
        onClick={() =>
          props.url && props.onDownload(props.url, props.file.name)
        }
        type="button"
        className="flex w-full cursor-pointer flex-row items-center gap-2 rounded p-2 text-left hover:bg-2"
        title={`Click to download ${props.file.name}`}
      >
        <CustomIcon name="file" className="w-5 h-5 flex-shrink-0" />
        <span className="text-sm truncate">{props.file.name}</span>
        <CustomIcon name="download" className="w-4 h-4 ml-auto flex-shrink-0" />
      </button>
    )
  }

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate text-xs text-2">{props.file.name}</span>
        <button
          type="button"
          onClick={() =>
            props.url && props.onDownload(props.url, props.file.name)
          }
          className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs hover:bg-2"
          aria-label={`Download ${props.file.name}`}
        >
          <CustomIcon name="download" className="h-4 w-4" />
          Download
        </button>
      </div>
      <ZookeeperAttachment
        file={props.file}
        className="m-0 w-fit max-w-full cursor-zoom-in overflow-hidden rounded border b-4 bg-transparent p-0 text-left hover:opacity-80"
      >
        <ZookeeperAttachmentImage
          src={props.url}
          alt={props.file.name}
          className="block h-auto max-w-full"
          onError={() => setImageError(true)}
        />
      </ZookeeperAttachment>
    </div>
  )
}

const FileList = (props: { files: MlCopilotFile[] } & AttachmentFetchProps) => {
  const [objectUrls, setObjectUrls] = useState<Array<string | undefined>>([])

  const resolvedFiles = useMemo(
    () =>
      props.files.map((file) => {
        const attachmentRef = file.attachment_ref
        if (!attachmentRef) return file

        const fetchState =
          props.attachmentFetches?.[getZookeeperAttachmentKey(attachmentRef)]
        return fetchState?.status === 'loaded' ? fetchState.file : file
      }),
    [props.attachmentFetches, props.files]
  )

  // Hashes identify loaded bytes; inline files fall back to their contents.
  const contentKey = JSON.stringify(
    resolvedFiles.map((file) => [
      file.attachment_ref?.content_hash ?? file.data,
      file.mimetype,
      file.data.length > 0,
      isReplayAttachmentUnavailable(file),
    ])
  )

  useEffect(() => {
    // Create object URLs for all files
    const urls = resolvedFiles.map((file) =>
      isReplayAttachmentUnavailable(file) || file.data.length === 0
        ? undefined
        : bytesToDataUrl(file.data, file.mimetype)
    )
    setObjectUrls(urls)

    // Cleanup object URLs when component unmounts
    return () => {
      urls.forEach((url) => {
        if (url) {
          URL.revokeObjectURL(url)
        }
      })
    }
    // The key covers every file value used to create or skip an object URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey])

  const handleDownload = (url: string, filename: string) => {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const fileItems = resolvedFiles.map((file, index) => ({ file, index }))
  const imageFiles = fileItems.filter(({ file }) =>
    isImageMimetype(file.mimetype)
  )
  const otherFiles = fileItems.filter(
    ({ file }) => !isImageMimetype(file.mimetype)
  )

  const attachmentFetchItem = (index: number) => {
    const originalFile = props.files[index]
    const attachmentRef = originalFile.attachment_ref
    if (!attachmentRef || originalFile.data.length > 0) return null

    const fetchState =
      props.attachmentFetches?.[getZookeeperAttachmentKey(attachmentRef)]
    if (fetchState?.status === 'loaded') return null

    return (
      <AttachmentFetchItem
        key={`${originalFile.name}-${index}`}
        file={originalFile}
        attachmentRef={attachmentRef}
        fetchState={fetchState}
        onFetchAttachment={props.onFetchAttachment}
      />
    )
  }

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-3">
      {imageFiles.map(({ file, index }) => {
        if (isReplayAttachmentUnavailable(file)) {
          return (
            <UnavailableFileItem key={`${file.name}-${index}`} file={file} />
          )
        }
        const fetchItem = attachmentFetchItem(index)
        if (fetchItem) return fetchItem

        const url = objectUrls[index]
        return (
          <ImageFileItem
            key={`${file.name}-${index}`}
            file={file}
            url={url}
            onDownload={handleDownload}
          />
        )
      })}
      {otherFiles.map(({ file, index }) => {
        if (isReplayAttachmentUnavailable(file)) {
          return (
            <UnavailableFileItem key={`${file.name}-${index}`} file={file} />
          )
        }
        const fetchItem = attachmentFetchItem(index)
        if (fetchItem) return fetchItem

        const url = objectUrls[index]
        return (
          <button
            key={`${file.name}-${index}`}
            onClick={() => url && handleDownload(url, file.name)}
            className="flex flex-row gap-2 items-center cursor-pointer hover:bg-chalkboard-20 dark:hover:bg-chalkboard-90 p-2 rounded text-left w-full"
            title={`Click to download ${file.name}`}
          >
            <CustomIcon name="file" className="w-5 h-5 flex-shrink-0" />
            <span className="text-sm truncate">{file.name}</span>
            <CustomIcon
              name="download"
              className="w-4 h-4 ml-auto flex-shrink-0"
            />
          </button>
        )
      })}
    </div>
  )
}

export const FilesSnapshot = (
  props: { files: MlCopilotFile[] } & AttachmentFetchProps
) => {
  return (
    <ThoughtContainer
      heading={
        <ThoughtHeader icon={<CustomIcon name="file" className="w-6 h-6" />}>
          {props.files.length === 1
            ? 'Zookeeper File'
            : `Zookeeper Files (${props.files.length})`}
        </ThoughtHeader>
      }
    >
      {/* Using a custom content wrapper without height restriction for images */}
      <div className="min-w-0 max-w-full pt-4 pb-4 border-l pl-5 ml-3 b-3">
        <FileList
          files={props.files}
          attachmentFetches={props.attachmentFetches}
          onFetchAttachment={props.onFetchAttachment}
        />
      </div>
    </ThoughtContainer>
  )
}

export const ExportDownloadFiles = (
  props: { files: MlCopilotFile[] } & AttachmentFetchProps
) => {
  return (
    <div
      className="mt-3 min-w-0 max-w-full rounded-sm border b-4"
      data-testid="ml-response-download-files"
    >
      <FileList
        files={props.files}
        attachmentFetches={props.attachmentFetches}
        onFetchAttachment={props.onFetchAttachment}
      />
    </div>
  )
}

interface Range {
  start: number
  end?: number
}

const fromDataToComponent = (
  thought: MlCopilotServerMessage,
  options: {
    key?: string | number
    setAnyRowCollapse: React.Dispatch<React.SetStateAction<IRowCollapse[]>>
    keyIndex: number
  } & AttachmentFetchProps
) => {
  if ('reasoning' in thought) {
    const type = thought.reasoning.type
    switch (type) {
      case 'text': {
        return (
          <div key={options.key}>
            <Text content={thought.reasoning.content} />
            <Spacer
              setAnyRowCollapse={options.setAnyRowCollapse}
              keyIndex={options.keyIndex}
            />
          </div>
        )
      }
      case 'markdown': {
        return (
          <NothingInParticular
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            content={(thought.reasoning as { content: string }).content}
          />
        )
      }
      case 'kcl_code_examples': {
        return (
          <KclCodeExamples
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            content={thought.reasoning.content}
          />
        )
      }
      case 'feature_tree_outline': {
        return (
          <FeatureTreeOutline
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            content={thought.reasoning.content}
          />
        )
      }
      case 'design_plan': {
        return (
          <DesignPlan
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            steps={thought.reasoning.steps}
          />
        )
      }
      case 'kcl_docs': {
        return (
          <KclDocs
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            content={thought.reasoning.content}
          />
        )
      }
      case 'kcl_code_error': {
        return (
          <ErroneousThing
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
            key={options.key}
            content={thought.reasoning.error}
          />
        )
      }

      case 'generated_kcl_code': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Updated}
            filename={undefined}
            code={thought.reasoning.code}
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }
      case 'created_kcl_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Created}
            filename={thought.reasoning.file_name}
            code={thought.reasoning.content}
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }

      case 'updated_kcl_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Updated}
            filename={thought.reasoning.file_name}
            code={thought.reasoning.content}
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }

      case 'deleted_kcl_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Deleted}
            filename={thought.reasoning.file_name}
            code={undefined}
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }

      case 'created_project_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Created}
            filename={thought.reasoning.file_name}
            code={thought.reasoning.content}
            label="Project File"
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }

      case 'updated_project_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Updated}
            filename={thought.reasoning.file_name}
            code={thought.reasoning.content}
            label="Project File"
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }

      case 'deleted_project_file': {
        return (
          <GeneratedKclCode
            key={options.key}
            operation={EGeneratedKclCode.Deleted}
            filename={thought.reasoning.file_name}
            code={undefined}
            label="Project File"
            setAnyRowCollapse={options.setAnyRowCollapse}
            keyIndex={options.keyIndex}
          />
        )
      }
    }
  }

  if ('files' in thought) {
    const reasoningFiles = thought.files.files.filter(
      (file) => !isExportDownloadFile(file)
    )
    return reasoningFiles.length > 0 ? (
      <FilesSnapshot
        key={options.key}
        files={reasoningFiles}
        attachmentFetches={options.attachmentFetches}
        onFetchAttachment={options.onFetchAttachment}
      />
    ) : null
  }

  return null
}

export const Thinking = (
  props: {
    thoughts?: MlCopilotServerMessage[]
    isDone: boolean
    onlyShowImmediateThought: boolean
    activityNotice?: ReactElement
  } & AttachmentFetchProps
) => {
  const refViewFull = useRef<HTMLDivElement>(null)
  const isProgrammaticScrollRef = useRef(false)
  const userHasInteractedWithPaneRef = useRef(false)
  const [userHasManuallyScrolled, setUserHasManuallyScrolled] = useState(false)
  const [anyRowCollapse, setAnyRowCollapse] = useState<IRowCollapse[]>([])
  const collapseAndClearAllRows = useCallback(() => {
    anyRowCollapse.forEach((row) => {
      row.fn()
    })
    setAnyRowCollapse([])
  }, [anyRowCollapse])

  const reasoningThoughts =
    props.thoughts?.filter((x: MlCopilotServerMessage) => {
      return (
        ('activity' in x && parseZookeeperActivity(x) !== undefined) ||
        'reasoning' in x ||
        ('files' in x &&
          x.files.files.some((file) => !isExportDownloadFile(file)))
      )
    }) ?? []
  const activityItems = collectActivityItems(reasoningThoughts)
  const hasStructuredActivity = activityItems.some(
    (item) => item.kind !== 'legacy'
  )

  // Resume reasoning autoscroll when a new prompt is sent
  useEffect(() => {
    if (reasoningThoughts.length === 0) {
      userHasInteractedWithPaneRef.current = false
      setUserHasManuallyScrolled(false)
    }
  }, [reasoningThoughts.length])

  const onReasoningPaneInteraction = useCallback(() => {
    isProgrammaticScrollRef.current = false
    userHasInteractedWithPaneRef.current = true
  }, [])

  const onReasoningScroll = useCallback(() => {
    const el = refViewFull.current
    if (!el) return

    if (isProgrammaticScrollRef.current) {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 4
      if (atBottom) {
        isProgrammaticScrollRef.current = false
      }
      return
    }
    // Show the scrollbar after user has manually scrolled
    if (userHasInteractedWithPaneRef.current) {
      setUserHasManuallyScrolled(true)
    }
  }, [])

  useEffect(() => {
    if (props.onlyShowImmediateThought === true || userHasManuallyScrolled) {
      return
    }

    // Autoscroll to the bottom until the user manually scrolls
    requestAnimationFrame(() => {
      if (refViewFull.current === null) {
        return
      }

      isProgrammaticScrollRef.current = true
      refViewFull.current.scrollTo({
        top: refViewFull.current.scrollHeight,
        behavior: 'instant',
      })
    })
  }, [
    reasoningThoughts.length,
    props.onlyShowImmediateThought,
    userHasManuallyScrolled,
  ])

  if (props.thoughts === undefined) {
    return (
      // zds-performance-exception: activity-indicator -- Display immediate pending reasoning activity while waiting for streamed thoughts, without withholding received content.
      <div className="animate-shimmer p-2">
        <Generic content={'Thinking...'} />
      </div>
    )
  }

  // Structured activity replaces the old progress text and model summary.
  // Retain file and other rich artifacts, and keep old conversations unchanged.
  const displayedItems = hasStructuredActivity
    ? activityItems.flatMap((item): ActivityItem[] => {
        if (item.kind !== 'legacy' || !('reasoning' in item.message)) {
          return [item]
        }
        const warningText = legacyAttachmentWarningText(item.message)
        if (warningText !== undefined)
          return [{ kind: 'warning', text: warningText }]
        const reasoning = item.message.reasoning
        return reasoning.type === 'text' || reasoning.type === 'markdown'
          ? []
          : [item]
      })
    : activityItems
  const sections = hasStructuredActivity
    ? groupActivityItems(displayedItems)
    : undefined
  const componentThoughts: (ReactElement | null)[] = sections
    ? sections.map((section, sectionIndex) => {
        if (section.kind === 'commentary') {
          return (
            <div key={sectionIndex} className="py-1">
              <MarkdownText text={section.text} />
            </div>
          )
        }
        if (section.kind === 'warning') {
          return (
            <div
              key={sectionIndex}
              role="note"
              className="my-2 flex items-start gap-2 rounded bg-chalkboard-20 px-2 py-1.5 text-chalkboard-70 dark:bg-chalkboard-80 dark:text-chalkboard-30"
            >
              <CustomIcon
                name="triangleExclamation"
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span>{section.text}</span>
            </div>
          )
        }
        return (
          <ActionGroup
            key={`${section.startIndex}-${sectionIndex}`}
            items={section.items}
            isDone={props.isDone}
          >
            {section.items.map((item, actionIndex) =>
              item.kind === 'tool' ? (
                <ToolActivityRow
                  key={`${item.call_id}-${actionIndex}`}
                  tool={item}
                  isDone={props.isDone}
                />
              ) : (
                fromDataToComponent(item.message, {
                  key: actionIndex,
                  setAnyRowCollapse,
                  keyIndex: section.startIndex + actionIndex,
                  attachmentFetches: props.attachmentFetches,
                  onFetchAttachment: props.onFetchAttachment,
                })
              )
            )}
          </ActionGroup>
        )
      })
    : displayedItems.map((item, index) => {
        if (item.kind !== 'legacy') return null
        return fromDataToComponent(item.message, {
          key: index,
          setAnyRowCollapse,
          keyIndex: index,
          attachmentFetches: props.attachmentFetches,
          onFetchAttachment: props.onFetchAttachment,
        })
      })

  if (props.isDone && !hasStructuredActivity) {
    componentThoughts.push(<End key={reasoningThoughts.length} />)
  }
  if (props.activityNotice) {
    const firstCommentaryIndex =
      sections?.findIndex((section) => section.kind === 'commentary') ?? -1
    componentThoughts.splice(firstCommentaryIndex + 1, 0, props.activityNotice)
  }

  const lastCommentary = activityItems.findLast(
    (item) => item.kind === 'commentary'
  )
  const lastTool = activityItems.findLast((item) => item.kind === 'tool')
  const lastImmediateThought = reasoningThoughts.findLast(
    (thought) =>
      'reasoning' in thought &&
      (thought.reasoning.type === 'text' ||
        thought.reasoning.type === 'markdown')
  )

  const isImmediateThinking =
    lastImmediateThought !== undefined &&
    'reasoning' in lastImmediateThought &&
    lastImmediateThought.reasoning.type === 'markdown'
  const immediateThoughtContent =
    lastImmediateThought !== undefined &&
    'reasoning' in lastImmediateThought &&
    lastImmediateThought.reasoning.type === 'text'
      ? lastImmediateThought.reasoning.content
      : ''
  const componentLastGenericThought =
    lastCommentary?.kind === 'commentary' ? (
      <Generic content={lastCommentary.text} />
    ) : lastTool?.kind === 'tool' ? (
      <Generic
        content={`${lastTool.status === 'started' ? 'Running' : 'Finished'} ${lastTool.name.replaceAll('_', ' ')}`}
      />
    ) : isImmediateThinking ? (
      <div className="flex flex-row items-center gap-2">
        <CustomIcon name="brain" className="w-6 h-6" />
        <Generic content="Thinking" />
      </div>
    ) : (
      <Generic content={immediateThoughtContent} />
    )

  const ViewFull = (
    <div
      data-testid="ml-response-thinking-view"
      ref={refViewFull}
      role="region"
      style={hasStructuredActivity ? undefined : { maxHeight: '20lh' }}
      className={
        hasStructuredActivity
          ? 'relative select-text overflow-visible text-2 text-xs bg-2 rounded-md px-3 py-2'
          : `relative select-text overflow-auto text-2 text-xs bg-1 b-4 rounded-md pl-2 pr-2 pt-4 pb-6 border shadow-md ${!userHasManuallyScrolled ? 'scrollbar-hide' : ''}`
      }
      onScroll={onReasoningScroll}
      onWheel={onReasoningPaneInteraction}
      onTouchStart={onReasoningPaneInteraction}
      onPointerDown={onReasoningPaneInteraction}
      onKeyDown={onReasoningPaneInteraction}
    >
      {componentThoughts.length > 0 ? componentThoughts : <PlaceholderLine />}
      {!hasStructuredActivity && anyRowCollapse.length > 0 && (
        <button
          className="absolute flex justify-center items-center flex-none bottom-8 right-3 bg-chalkboard-10/80 dark:bg-chalkboard-100/50 hover:bg-chalkboard-10 dark:hover:bg-chalkboard-100 "
          onClick={collapseAndClearAllRows}
        >
          Collapse all
        </button>
      )}
    </div>
  )

  const ViewImmediate = (
    // zds-performance-exception: activity-indicator -- Keep the live reasoning placeholder visibly active while content streams; its content is rendered immediately.
    <div data-testid="thinking-immediate" className="animate-shimmer p-2 pb-4">
      {componentLastGenericThought}
    </div>
  )

  return props.onlyShowImmediateThought ? ViewImmediate : ViewFull
}
