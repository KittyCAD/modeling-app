import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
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
import type { ZookeeperSessionEntry } from '@src/lib/zookeeper/registry/runtime'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import styles from './ZookeeperProjectDrawer.module.css'

const PROJECT_PAGE_SIZE = 20

export function ZookeeperProjectDrawer({
  paneToggle,
  session,
  currentProject,
  projectModificationTimes,
  history,
  home,
  open,
  openProject,
  selectedKey,
}: {
  paneToggle: ReactNode
  session: ReadonlySignal<ZookeeperSessionEntry | undefined>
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
}) {
  useSignals()
  const app = useApp()
  const projectActions = app.registry.required(homeProjectActionsService)
  const projects = app.registry.observe(homeProjectEntriesFacet).value
  const railRef = useRef<HTMLElement>(null)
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
  const active = session.value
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
  const activeId =
    active?.projectPath === activePath
      ? active?.controller.currentConversationId.value
      : undefined
  const sortByModified = getSortFunction<HomeProjectEntry>('modified:desc')
  const modificationTimes = projectModificationTimes.value
  const rows = drawerProjects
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

  return (
    <>
      <div className="relative w-[5.5rem] shrink-0">
        <aside
          ref={railRef}
          aria-label="Project drawer"
          className={`absolute inset-y-0 right-0 z-30 border-l b-4 bg-1 ${expanded ? 'w-[min(19rem,75vw)]' : 'w-full'}`}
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
            <div className={styles.paneToggle}>{paneToggle}</div>
            <ProjectConversationList
              rows={visibleRows}
              fileOperations={app.fileOperations}
              watchRemoteThumbnail={projectActions.watchRemoteThumbnail}
              previewKey={question?.key}
              composingKey={composing ? question?.key : undefined}
              compact={!expanded}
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
                home.runConversationAction(
                  project,
                  id,
                  app.singletons.kclManager,
                  { type: 'resume' }
                )
              }
              onCancel={({ project, id }) =>
                home.cancelConversation(project, id)
              }
              onQuestionLeave={close}
              onThumbnailEnter={() => setExpanded(true)}
              onNewConversation={startNew}
            >
              {(hasMoreProjects || history.hasMore.value) && (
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
                home.runConversationAction(
                  question.project,
                  question.id,
                  app.singletons.kclManager,
                  { type: 'prompt', prompt: answer }
                )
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
