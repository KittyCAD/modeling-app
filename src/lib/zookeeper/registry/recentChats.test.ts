import { signal } from '@preact/signals-core'
import { contribute, provide, Registry, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import workspaces from '@src/lib/workspaces/registry'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area as workspaceArea } from '@src/lib/workspaces/presets'
import {
  workspaceVisibility,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import {
  homeComposerHandoff,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import {
  conversationKey,
  zookeeperHomeService,
} from '@src/lib/zookeeper/registry/contract'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import {
  recentChatsArea,
  recentChatsService,
} from '@src/lib/zookeeper/registry/recentChats'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'
import {
  composerDraftService,
  composerDrafts,
} from '@src/lib/zookeeper/registry/drafts'

it('tracks completion and read state while no chat list is mounted and releases its Area on removal', async () => {
  await using registry = new Registry()
  const area = slot([recentChatsArea])
  const chat = signal<ProjectConversationSummary>({
    id: 'reply',
    label: 'Draw a pin',
    updatedAt: 1,
    status: 'working',
    preparing: false,
    summaryLoading: false,
    queuedPromptCount: 0,
  })
  await registry.configure([
    area,
    homeComposerHandoff,
    workspaceVisibility,
    contribute(homeProjectEntriesFacet, () => ({
      source: 'local' as const,
      status: 'local' as const,
      name: 'Pin',
      localProjectPath: '/pin',
      readWriteAccess: true,
    })),
    provide(zookeeperHomeService, {
      conversationsFor: () => [chat.value],
      selectConversation: vi.fn(),
      runConversationAction: vi.fn(),
      cancelConversation: vi.fn(),
      setPaneOpen: vi.fn(),
    }),
  ])
  const contribution = registry
    .get(workspaceAreasFacet)
    .find((a) => a.id === 'zookeeper.recent')
  expect(contribution?.label).toBe('Chats')
  if (contribution?.scope !== 'global')
    throw new Error('Expected a global chat list')
  expect(contribution.badge?.value).toBe(0)
  const visibility = registry.required(workspaceVisibilityService)
  const pane = { id: 'ttc', scope: 'project' } as const
  visibility.attach(
    createArrangement({
      id: 'chat',
      label: 'Chat',
      defaultVersion: 1,
      defaultScope: 'project',
      layout: workspaceArea('chat', 'project', pane.id),
    })
  )
  chat.value = { ...chat.value, status: 'complete', updatedAt: 2 }
  expect(contribution.badge?.value).toBe(1)
  registry
    .required(homeComposerPrompts)
    .setActiveKey(conversationKey('/pin', 'reply'))
  expect(contribution.badge?.value).toBe(0)
  visibility.setOpen(pane, false)
  chat.value = { ...chat.value, status: 'question', updatedAt: 3 }
  expect(contribution.badge?.value).toBe(1)
  const sessions = registry.required(homeComposerPrompts)
  const close = sessions.attachDialog()
  expect(contribution.badge?.value).toBe(0)
  close()
  chat.value = { ...chat.value, status: 'error', updatedAt: 4 }
  expect(contribution.badge?.value).toBe(1)
  visibility.setOpen(pane, true)
  expect(contribution.badge?.value).toBe(0)
  // A new project can still be connecting when this reply finishes.
  const release = sessions.setActiveKey(conversationKey('/pin', 'reply'))
  release()
  chat.value = { ...chat.value, status: 'working', updatedAt: 5 }
  chat.value = { ...chat.value, status: 'complete', updatedAt: 6 }
  expect(contribution.badge?.value).toBe(1)
  const previous = sessions.setActiveKey(conversationKey('/pin', 'reply'))
  const next = sessions.setActiveKey(conversationKey('/pin', 'reply'))
  previous()
  expect(sessions.activeKey.peek()).toBe(conversationKey('/pin', 'reply'))
  next()
  expect(sessions.activeKey.peek()).toBeUndefined()
  await registry.replace(area, [])
  expect(registry.get(workspaceAreasFacet)).toHaveLength(0)
  expect(registry.optional(recentChatsService)).toBeUndefined()
  await registry.replace(area, [recentChatsArea])
  expect(registry.required(recentChatsService).rows.value).toMatchObject([
    { label: 'Draw a pin', status: 'complete' },
  ])
})

it('only lists a blank first prompt after New chat and never saves it as history', async () => {
  await using registry = new Registry()
  await registry.configure([
    recentChatsArea,
    composerDrafts,
    homeComposerHandoff,
  ])
  const sessions = registry.required(homeComposerPrompts)
  const drafts = registry.required(composerDraftService).current.value
  const { rows, unread } = registry.required(recentChatsService)
  const key = firstPromptKey()
  const leave = sessions.attachHome(key, vi.fn())
  expect(rows.value).toEqual([])
  sessions.startDraft()
  sessions.startDraft()
  expect(rows.value).toMatchObject([
    { key, label: 'New chat', projectName: 'New project' },
  ])
  expect(drafts.firstPrompts.value).toEqual([])
  expect(unread.value.size).toBe(0)
  drafts.get(key).setText('Turn the handle')
  expect(rows.value).toMatchObject([{ key, label: 'Turn the handle' }])
  drafts.get(key).setText('   ')
  expect(rows.value).toMatchObject([{ key, label: 'New chat' }])
  leave()
  expect(rows.value).toEqual([])
})

it('leaves a project draft behind when switching tabs directly to Home', async () => {
  await using registry = new Registry()
  await registry.configure([
    recentChatsArea,
    composerDrafts,
    homeComposerHandoff,
    workspaces,
    contribute(homeProjectEntriesFacet, () => ({
      source: 'local' as const,
      status: 'local' as const,
      name: 'Gear',
      localProjectPath: '/gear',
      readWriteAccess: true,
    })),
  ])
  const tabs = registry.required(workspaceTabsService)
  const sessions = registry.required(homeComposerPrompts)
  const { rows } = registry.required(recentChatsService)
  const drafts = registry.required(composerDraftService).current.value
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  function visitGear() {
    const opening = projects.openProject({
      contents: { name: 'Gear', path: '/gear', children: [] },
      metadata: { title: 'Gear', readWriteAccess: true },
    })
    tabs.visitProject(
      { scope: 'project', project: { kind: 'local', path: '/gear' } },
      opening,
      projects.retain
    )
    projects.suspend()
  }
  visitGear()
  sessions.startDraft('/gear')
  expect(rows.value).toMatchObject([{ label: 'New chat', projectName: 'Gear' }])
  tabs.visitHome('/home')
  expect(rows.value).toEqual([])
  visitGear()
  sessions.startDraft('/gear')
  drafts.get(firstPromptKey('/gear')).setText('Add teeth')
  tabs.visitHome('/home')
  expect(sessions.draftRequest.value).toBeUndefined()
  expect(rows.value).toMatchObject([
    { label: 'Add teeth', projectName: 'Gear' },
  ])
})

it('shows unsent prompts only in the Recent Chats list that owns them', async () => {
  await using home = new Registry()
  await using other = new Registry()
  await home.configure([recentChatsArea, composerDrafts])
  await other.configure([recentChatsArea, composerDrafts])
  const draft = home
    .required(composerDraftService)
    .current.value.get(firstPromptKey())
  draft.setText('Make a bracket')
  expect(home.required(recentChatsService).rows.value).toMatchObject([
    { label: 'Make a bracket', projectName: 'New project' },
  ])
  expect(other.required(recentChatsService).rows.value).toEqual([])
  draft.setText('')
  expect(home.required(recentChatsService).rows.value).toEqual([])
})
