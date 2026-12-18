import { signal } from '@preact/signals-core'
import { contribute, provide, Registry, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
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
      watchProject: vi.fn(),
      isPreviewLoading: vi.fn(),
      selectConversation: vi.fn(),
      runConversationAction: vi.fn(),
      cancelConversation: vi.fn(),
      setPaneOpen: vi.fn(),
    }),
  ])
  const contribution = registry
    .get(workspaceAreasFacet)
    .find((a) => a.label === 'Recent Chats')
  if (contribution?.scope !== 'global')
    throw new Error('Expected a global chat list')
  expect(contribution.empty?.value).toBe(false)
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
  await registry.replace(area, [])
  expect(registry.get(workspaceAreasFacet)).toHaveLength(0)
  expect(registry.optional(recentChatsService)).toBeUndefined()
  await registry.replace(area, [recentChatsArea])
  expect(registry.required(recentChatsService).rows.value).toMatchObject([
    { label: 'Draw a pin', status: 'error' },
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
