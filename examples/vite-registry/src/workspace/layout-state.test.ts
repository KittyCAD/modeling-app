import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createRegistry } from '../core/registry.ts'
import { statePersistence } from '../core/state-slice.ts'
import { createWorkspaceLayoutState } from './layout-state.ts'

function workspaceLayout(initial: string | null) {
  let snapshot = initial
  const writes: string[] = []
  const layout = createWorkspaceLayoutState({
    read: () => snapshot,
    write(next) {
      snapshot = next
      writes.push(next)
    },
  })
  const registry = createRegistry(statePersistence, [layout.extension])
  return { layout, slice: registry.read(statePersistence.slices)[0], writes }
}

test('a shared layout overrides local preferences for one visit until the recipient saves it', () => {
  const sender = workspaceLayout(null)
  const link = new URL('https://example.test/?theme=dark#workspace')
  sender.slice.hydrate(link)
  sender.layout.set({ statusBarVisible: false })
  sender.slice.publishShare(link)

  const ownLayout = '{"version":1,"statusBarVisible":true}'
  const recipient = workspaceLayout(ownLayout)
  recipient.slice.hydrate(link)
  equal(recipient.layout.value.value.statusBarVisible, false)
  equal(recipient.layout.shared.value, true)

  const ambient = new URL(link)
  recipient.slice.clearShare(ambient)
  equal(ambient.href, 'https://example.test/?theme=dark#workspace')
  recipient.layout.set({ statusBarVisible: true })
  recipient.slice.endVisit()
  equal(recipient.layout.value.value.statusBarVisible, true)
  deepEqual(recipient.writes, [])

  recipient.slice.hydrate(link)
  recipient.layout.save()
  recipient.slice.endVisit()
  equal(recipient.layout.shared.value, false)
  equal(recipient.layout.value.value.statusBarVisible, false)
  deepEqual(recipient.writes, ['{"version":1,"statusBarVisible":false}'])
})

test('invalid and unsupported shared layouts leave the durable layout intact', () => {
  const recipient = workspaceLayout('{"version":1,"statusBarVisible":false}')
  for (const invalid of ['bad json', '{"version":2,"statusBarVisible":true}', '{"version":1}']) {
    const link = new URL('https://example.test/#workspace')
    link.searchParams.set('layout', invalid)
    recipient.slice.hydrate(link)
    equal(recipient.layout.value.value.statusBarVisible, false)
    equal(recipient.layout.shared.value, false)
  }
  deepEqual(recipient.writes, [])
})
