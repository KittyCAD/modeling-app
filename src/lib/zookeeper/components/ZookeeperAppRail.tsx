import type { ReadonlySignal, Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { isDesktop } from '@src/lib/isDesktop'
import { getFileRoute } from '@src/lib/paths'
import type { Project } from '@src/lib/project'
import { getSortFunction } from '@src/lib/sorting'
import {
  ConversationQuestionPreview,
  useConversationPreview,
} from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { conversationKey } from '@src/lib/zookeeper/registry/conversationSelection'
import { reportRejection } from '@src/lib/trap'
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
import { routerService } from '@src/registry/contracts/router'
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'

const ZookeeperConversationPanel = lazy(async () => {
  const { ZookeeperConversationPanel } = await import(
    '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
  )
  return { default: ZookeeperConversationPanel }
})

export function ZookeeperAppRail({
  session,
  readOnlyProject,
  projectModificationTimes,
  home,
  open,
  selectedKey,
}: {
  session: ReadonlySignal<ZookeeperSessionEntry | undefined>
  readOnlyProject: ReadonlySignal<Project | undefined>
  projectModificationTimes: ReadonlySignal<ReadonlyMap<string, number>>
  home: ZookeeperHomeService
  open: Signal<boolean>
  selectedKey: Signal<string | undefined>
}) {
  useSignals()
  const app = useApp()
  const navigate = app.registry.required(routerService).navigate
  const projectActions = app.registry.required(homeProjectActionsService)
  const projects = app.registry.observe(homeProjectEntriesFacet).value
  const railRef = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState(false)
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
    const anchor = Array.from(
      railRef.current?.querySelectorAll<HTMLElement>(
        '[data-conversation-key]'
      ) ?? []
    ).find((element) => element.dataset.conversationKey === preview.key)
    if (anchor) setPreview({ ...preview, anchor })
  }, [expanded, preview, setPreview])
  const expandedByClick = useRef(false)
  const active = session.value
  const readOnly = readOnlyProject.value
  const activePath = readOnly?.path ?? active?.projectPath
  const activeId = active?.controller.currentConversationId.value
  const conversations = new Map<string, RailConversation>()
  const sortByModified = getSortFunction<HomeProjectEntry>('modified:desc')
  const modificationTimes = projectModificationTimes.value
  const visibleRows = projects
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
      if (!summaries.length) return []
      const items = summaries.map((summary) => ({
        ...summary,
        key: conversationKey(path, summary.id),
        project,
        projectPath: path,
      }))
      for (const item of items) conversations.set(item.key, item)
      return [
        {
          project,
          path,
          active: path === activePath,
          conversations: items,
          pendingQuestion: items.find(
            ({ status, question }) => status === 'question' && question
          ),
        },
      ]
    })
  const selected =
    conversations.get(selectedKey.value ?? '') ??
    conversations.get(conversationKey(activePath ?? '', activeId))
  const previewed = conversations.get(preview?.key ?? '')
  const composing = preview?.source === 'compose'
  const question = composing || previewed?.question ? previewed : undefined

  if (!app.auth.isLoggedIn.value || !activePath) {
    return null
  }

  async function openProject(
    project: HomeProjectEntry,
    path: string,
    conversationId?: string
  ) {
    if (path === activePath) {
      home.selectConversation(path, conversationId)
      return
    }
    const result = await projectActions.open(project)
    if (!result?.defaultFile) return
    home.selectConversation(result.localProjectPath ?? path, conversationId)
    await navigate(getFileRoute(result.defaultFile))
  }

  const activate = (item: RailConversation, projectSelection = false) => {
    setExpanded(false)
    const isCurrent = item.projectPath === activePath && item.id === activeId
    if (!projectSelection && isCurrent && item.question) {
      open.value = false
      selectedKey.value = item.key
      if (preview?.key !== item.key) {
        setExpanded(true)
        setPreview({ key: item.key, source: 'summary' })
      }
      return
    }
    if (
      !projectSelection &&
      isCurrent &&
      open.value &&
      selected?.key === item.key
    ) {
      open.value = false
      return
    }
    void openProject(item.project, item.projectPath, item.id).catch(
      reportRejection
    )
  }

  const startNew = ({ project, path }: ProjectConversationRow) => {
    setExpanded(false)
    void openProject(project, path).catch(reportRejection)
  }

  const workspace = readOnly
    ? {
        readOnlyProjectPath: readOnly.path,
        title: readOnly.title?.trim() || readOnly.name,
      }
    : active &&
        (!selectedKey.value ||
          selectedKey.value === conversationKey(activePath, activeId))
      ? { controller: active.controller, title: active.projectName }
      : undefined
  return (
    <>
      <div className="relative w-36 shrink-0">
        <aside
          ref={railRef}
          aria-label="Zookeeper conversations"
          className={`absolute inset-y-0 left-0 z-30 border-r b-4 bg-1 shadow-[4px_0_12px_rgba(0,0,0,0.16)] ${expanded ? 'w-[23rem]' : 'w-36'}`}
          onMouseEnter={() => {
            railHovered.current = true
          }}
          onMouseLeave={() => {
            railHovered.current = false
            expandedByClick.current = false
            if (question) close()
            else setExpanded(false)
          }}
          onFocusCapture={(event) => {
            if (!event.currentTarget.contains(event.target)) return
            if (
              !(
                event.target instanceof Element &&
                event.target.closest('[data-question-thumbnail]')
              )
            )
              setExpanded(true)
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              if (question) close()
              else setExpanded(false)
            }
          }}
        >
          <div className="flex h-full min-w-0 flex-col overflow-hidden">
            <div className="flex h-11 shrink-0 items-center justify-between border-b b-4 px-3">
              <h2
                aria-label={expanded ? 'Zookeeper' : undefined}
                className="flex flex-1 text-xs font-normal"
              >
                <div
                  className={`flex flex-1 items-center gap-2 py-1 text-1 transition-[padding] duration-200 ease-out motion-reduce:transition-none ${expanded ? 'pl-0' : 'pl-10'}`}
                >
                  <video
                    aria-label="mlEphant"
                    className="h-8 w-8 shrink-0 object-contain"
                    muted
                    autoPlay
                    loop
                    playsInline
                  >
                    <source
                      src={`${isDesktop() ? '.' : ''}/zookeeper-idle-1.webm`}
                      type="video/webm"
                    />
                  </video>
                  <span
                    aria-hidden={!expanded}
                    className={`overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none ${expanded ? 'max-w-40 opacity-100' : 'max-w-0 opacity-0'}`}
                  >
                    Zookeeper
                  </span>
                </div>
              </h2>
            </div>
            <ProjectConversationList
              rows={visibleRows}
              fileOperations={app.fileOperations}
              watchRemoteThumbnail={projectActions.watchRemoteThumbnail}
              previewKey={question?.key}
              composingKey={composing ? question?.key : undefined}
              compact={!expanded}
              onOpenProject={(row) => {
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
                  expandedByClick.current = true
                  setExpanded(true)
                  setPreview({ key: pending.key, source: 'summary' })
                  return
                }
                keep()
                const recent = row.conversations[0]
                if (recent) activate(recent, true)
              }}
              selectedKey={open.value ? selected?.key : undefined}
              onSelect={activate}
              onPreview={({ key, question }, anchor, source) => {
                if (source === 'thumbnail' && expandedByClick.current) return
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
            />
          </div>
          {question && preview?.anchor && (
            <ConversationQuestionPreview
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
      {open.value && workspace && (
        <main
          aria-label="Conversation workspace"
          className="flex h-full w-[min(32rem,calc(100vw-24.5rem))] min-w-0 flex-col overflow-hidden border-r b-4 bg-1 shadow-[8px_0_24px_rgba(0,0,0,0.16)]"
        >
          <Suspense fallback={<p className="p-4">Loading Zookeeper...</p>}>
            <ZookeeperConversationPanel
              {...workspace}
              onClose={() => {
                open.value = false
              }}
            />
          </Suspense>
        </main>
      )}
    </>
  )
}
