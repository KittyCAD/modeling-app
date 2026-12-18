import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { FollowToggle } from '@src/lib/zookeeper/components/FollowToggle'
import { useApp } from '@src/lib/boot'
import {
  getHomeProjectDisplayName,
  homeProjectEntryFromProject,
} from '@src/lib/homeProjects'
import type { Project } from '@src/lib/project'
import { getSortFunction } from '@src/lib/sorting'
import {
  ConversationQuestionPreview,
  useConversationPreview,
} from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import {
  conversationKey,
  type ZookeeperHomeService,
} from '@src/lib/zookeeper/registry/contract'
import { reportRejection, trap } from '@src/lib/trap'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import {
  ProjectConversationList,
  type ConversationPreviewSource,
  type RailConversation,
  type ProjectConversationRow,
} from '@src/lib/zookeeper/components/ProjectConversationList'
import type { ConversationAction } from '@src/lib/zookeeper/registry/contract'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import styles from './ZookeeperProjectDrawer.module.css'

const PROJECT_PAGE_SIZE = 20
const projectChatsVisibleKey = 'zoo.zookeeper.projectChatsVisible'

type DrawerProps = {
  inWorkspace?: boolean
  paneToggle: ReactNode
  activeId: ReadonlySignal<string | undefined>
  currentProject: ReadonlySignal<Project | undefined>
  projectModificationTimes: ReadonlySignal<ReadonlyMap<string, number>>
  history: {
    hasMore: ReadonlySignal<boolean>
    loading: ReadonlySignal<boolean>
    loadMore(): Promise<Error | undefined>
  }
  home: ZookeeperHomeService
  open: ReadonlySignal<boolean>
  openProject: (
    project: HomeProjectEntry,
    conversationId?: string
  ) => Promise<void>
  selectedKey: ReadonlySignal<string | undefined>
}

export function ZookeeperProjectDrawer(props: DrawerProps) {
  useSignals()
  const app = useApp()
  const projectActions = app.registry.required(homeProjectActionsService)
  return (
    <ProjectDrawerView
      {...props}
      activeId={props.activeId.value}
      projects={app.registry.observe(homeProjectEntriesFacet).value}
      fileOperations={app.fileOperations}
      watchRemoteThumbnail={projectActions.watchRemoteThumbnail}
      runAction={(project, id, action) =>
        props.home.runConversationAction(
          project,
          id,
          () => app.singletons.kclManager,
          action
        )
      }
    />
  )
}

function ProjectDrawerView({
  inWorkspace = false,
  paneToggle,
  activeId,
  currentProject,
  projectModificationTimes,
  history,
  home,
  open,
  openProject,
  selectedKey,
  projects,
  fileOperations,
  watchRemoteThumbnail,
  runAction,
}: Omit<DrawerProps, 'activeId' | 'home'> &
  Pick<
    React.ComponentProps<typeof ProjectConversationList>,
    'fileOperations' | 'watchRemoteThumbnail'
  > & {
    activeId?: string
    home: Pick<
      ZookeeperHomeService,
      'conversationsFor' | 'cancelConversation' | 'setPaneOpen'
    >
    projects: readonly HomeProjectEntry[]
    runAction: (
      project: HomeProjectEntry,
      id: string,
      action: ConversationAction
    ) => Promise<Error | undefined>
  }) {
  useSignals()
  const railRef = useRef<HTMLElement>(null)
  const [showProjectChats, setShowProjectChats] = useState(() => {
    if (inWorkspace) return true
    try {
      return window.localStorage.getItem(projectChatsVisibleKey) !== 'false'
    } catch {
      return true
    }
  })
  const [expanded, setExpanded] = useState(false)
  const [projectCount, setProjectCount] = useState(PROJECT_PAGE_SIZE)
  const railHovered = useRef(false)
  const { preview, setPreview, keep, close, dismiss } = useConversationPreview<{
    key: string
    source: ConversationPreviewSource
    anchor?: HTMLElement
  }>(() => {
    if (!railHovered.current) setExpanded(false)
  })
  useLayoutEffect(() => {
    if (!expanded || !preview || preview.anchor) return
    const anchor = railRef.current?.querySelector<HTMLElement>(
      `[data-conversation-key="${CSS.escape(preview.key)}"]`
    )
    if (anchor) setPreview({ ...preview, anchor })
  }, [expanded, preview, setPreview])
  const activeProject = currentProject.value
  const activePath = activeProject?.path
  const drawerProjects =
    activeProject &&
    !projects.some((entry) => conversationProjectPath(entry) === activePath)
      ? [
          ...projects,
          {
            ...homeProjectEntryFromProject(activeProject),
            id: activeProject.path,
          },
        ]
      : projects
  const sortByModified = getSortFunction<HomeProjectEntry>('modified:desc')
  const modificationTimes = projectModificationTimes.value
  const rows = (showProjectChats ? drawerProjects : [])
    .toSorted((a, b) => {
      const modified = (project: HomeProjectEntry) =>
        Math.max(
          project.modified ?? Number.NEGATIVE_INFINITY,
          modificationTimes.get(conversationProjectPath(project) ?? '') ??
            Number.NEGATIVE_INFINITY
        )
      return sortByModified(
        { ...a, modified: modified(a) },
        { ...b, modified: modified(b) }
      )
    })
    .flatMap((project) => {
      const path = conversationProjectPath(project)
      if (!path) return []
      const summaries = home.conversationsFor(project)
      const isActive = path === activePath
      if (summaries.length === 0 && !isActive) return []
      const items = summaries.map((summary) => ({
        ...summary,
        key: conversationKey(path, summary.id),
        project,
        projectPath: path,
      }))
      return [
        {
          project,
          path,
          active: isActive,
          conversations: items,
          pendingQuestion: items.find(
            ({ status, question }) => status === 'question' && question
          ),
        },
      ]
    })
  const visibleRows = rows.filter(
    (row, index) => index < projectCount || row.active
  )
  const hasMoreProjects = visibleRows.length < rows.length
  const hasMoreHistory = showProjectChats && history.hasMore.value
  const waitingForPage = !hasMoreProjects && history.loading.value
  const conversations = new Map<string, RailConversation>()
  for (const row of visibleRows) {
    for (const item of row.conversations) conversations.set(item.key, item)
  }
  const selected =
    conversations.get(selectedKey.value ?? '') ??
    conversations.get(conversationKey(activePath ?? '', activeId))
  const previewed = conversations.get(preview?.key ?? '')
  const composing = preview?.source === 'compose'
  const question = composing || previewed?.question ? previewed : undefined
  const leaveDrawer = () => {
    if (question) close()
    else setExpanded(false)
  }

  const activate = (item: RailConversation) => {
    setExpanded(false)
    const isCurrent = item.projectPath === activePath && item.id === activeId
    if (isCurrent && item.question) {
      home.setPaneOpen(false)
      if (preview?.key !== item.key) {
        setExpanded(true)
        setPreview({ key: item.key, source: 'summary' })
      }
      return
    }
    if (isCurrent && open.value && selected?.key === item.key) {
      home.setPaneOpen(false)
      return
    }
    void openProject(item.project, item.id).catch(reportRejection)
  }

  const startNew = ({ project }: ProjectConversationRow) => {
    setExpanded(false)
    void openProject(project).catch(reportRejection)
  }

  const projectChatsLabel = showProjectChats
    ? 'Hide project chats'
    : 'Show project chats'
  const toggleProjectChats = () => {
    const next = !showProjectChats
    setShowProjectChats(next)
    if (!next) {
      dismiss()
      setExpanded(false)
    }
    try {
      window.localStorage.setItem(projectChatsVisibleKey, String(next))
    } catch {}
  }

  return (
    <>
      <div
        className={
          inWorkspace
            ? styles.area
            : `relative shrink-0 ${showProjectChats ? 'w-[5.5rem]' : 'w-10'}`
        }
      >
        <aside
          ref={railRef}
          aria-label="Project drawer"
          className={
            inWorkspace
              ? styles.contents
              : `absolute inset-y-0 right-0 z-30 border-l b-4 bg-1 ${expanded ? 'w-[min(19rem,75vw)]' : 'w-full'}`
          }
          onMouseEnter={() => {
            railHovered.current = true
          }}
          onMouseLeave={() => {
            railHovered.current = false
            leaveDrawer()
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              leaveDrawer()
          }}
        >
          <div className="flex h-full min-w-0 flex-col overflow-hidden">
            {!inWorkspace && (
              <>
                <div
                  className={`${styles.paneToggle} ${showProjectChats ? styles.neutralPaneToggle : ''}`}
                >
                  {paneToggle}
                </div>
                <button
                  type="button"
                  aria-label={projectChatsLabel}
                  aria-expanded={showProjectChats}
                  className="m-0 flex h-9 w-full shrink-0 items-center justify-center rounded-none border-0 border-b b-4 bg-transparent p-1 text-2 hover:bg-2 hover:text-default focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary aria-expanded:text-default"
                  onClick={toggleProjectChats}
                >
                  <CustomIcon
                    name="sidebarRight"
                    aria-hidden
                    className="size-5"
                  />
                  <Tooltip position="left">{projectChatsLabel}</Tooltip>
                </button>
                <FollowToggle expanded={expanded} compact={!showProjectChats} />
              </>
            )}
            <ProjectConversationList
              rows={visibleRows}
              fileOperations={fileOperations}
              watchRemoteThumbnail={watchRemoteThumbnail}
              previewKey={question?.key}
              composingKey={composing ? question?.key : undefined}
              compact={!inWorkspace && !expanded}
              paneOpen={open.value}
              onOpenProject={(row) => {
                if (row.active) {
                  dismiss()
                  home.setPaneOpen(!open.value)
                  return
                }
                const pending = row.pendingQuestion
                if (
                  pending &&
                  !(
                    expanded &&
                    question?.key === pending.key &&
                    preview?.source === 'summary'
                  )
                ) {
                  keep()
                  setExpanded(true)
                  setPreview({ key: pending.key, source: 'summary' })
                  return
                }
                keep()
                const recent = row.conversations[0]
                if (recent) activate(recent)
              }}
              selectedKey={open.value ? selected?.key : undefined}
              onSelect={activate}
              onPreview={({ key, question }, anchor, source) => {
                keep()
                if (preview?.key === key) {
                  if (source !== 'compose' && composing) return
                  if (source === 'thumbnail' && preview.source === 'summary')
                    return
                }
                if (source !== 'compose' && !question) return
                if (source === 'thumbnail') setExpanded(false)
                setPreview({ key, anchor, source })
              }}
              onResume={({ project, id }) =>
                runAction(project, id, { type: 'resume' })
              }
              onCancel={({ project, id }) =>
                home.cancelConversation(project, id)
              }
              onQuestionLeave={close}
              onThumbnailEnter={() => setExpanded(true)}
              onNewConversation={startNew}
            >
              {inWorkspace && rows.length === 0 && (
                <p className="p-3 text-sm text-2">
                  {history.loading.value
                    ? 'Loading projects…'
                    : 'No project chats yet'}
                </p>
              )}
              {(hasMoreProjects || hasMoreHistory) && (
                <div className="flex justify-center p-1">
                  <button
                    type="button"
                    className="rounded px-2 py-1 text-xs text-2 hover:bg-2 aria-disabled:opacity-50"
                    aria-label={hasMoreProjects ? 'More projects' : undefined}
                    aria-disabled={waitingForPage}
                    aria-busy={waitingForPage}
                    onClick={() => {
                      if (hasMoreProjects) {
                        setProjectCount((count) => count + PROJECT_PAGE_SIZE)
                        return
                      }
                      if (history.loading.peek()) return
                      void history
                        .loadMore()
                        .then((error) =>
                          trap(error, {
                            altErr: new Error(
                              'Could not load more conversations. Try again.'
                            ),
                          })
                        )
                        .catch(reportRejection)
                    }}
                  >
                    {hasMoreProjects ? 'More' : 'Load older chats'}
                  </button>
                </div>
              )}
            </ProjectConversationList>
          </div>
          {question && preview?.anchor && (
            <ConversationQuestionPreview
              side="left"
              projectName={getHomeProjectDisplayName(question.project)}
              key={question.key}
              question={composing ? undefined : question.question}
              anchor={preview.anchor}
              onReply={(answer) =>
                runAction(question.project, question.id, {
                  type: 'prompt',
                  prompt: answer,
                })
              }
              onOpen={keep}
              onClose={close}
              onDismiss={dismiss}
            />
          )}
        </aside>
      </div>
    </>
  )
}
