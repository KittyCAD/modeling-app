import { signal } from '@preact/signals-core'
import { contribute, provide, Registry, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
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
  chat.value = { ...chat.value, status: 'complete', updatedAt: 2 }
  expect(contribution.badge?.value).toBe(1)
  registry
    .required(homeComposerPrompts)
    .setActiveKey(conversationKey('/pin', 'reply'))
  expect(contribution.badge?.value).toBe(0)
  await registry.replace(area, [])
  expect(registry.get(workspaceAreasFacet)).toHaveLength(0)
  expect(registry.optional(recentChatsService)).toBeUndefined()
  await registry.replace(area, [recentChatsArea])
  expect(registry.required(recentChatsService).rows.value).toMatchObject([
    { label: 'Draw a pin', status: 'complete' },
  ])
})
