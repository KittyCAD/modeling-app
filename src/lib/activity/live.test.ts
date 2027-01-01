import { expect, it } from 'vitest'
import {
  liveActivities,
  activityType,
  liveActivitiesFacet,
} from '@src/lib/activity/registry/contract'
import { Registry, contribute } from 'plankton'
it('removes only the originating interaction on abort across all surfaces', async () => {
  const source = liveActivities()
  const registry = new Registry()
  await registry.configure([contribute(liveActivitiesFacet, source.items)])
  const feed = registry.observe(liveActivitiesFacet)
  const item = activityType('test', () => null)
  const a = new AbortController(),
    b = new AbortController()
  source.publish(item('a', 'A', {}), a.signal)
  source.publish(item('b', 'B', {}), b.signal)
  expect(feed.value).toHaveLength(2)
  a.abort()
  source.publish(item('a', 'A', {}), a.signal)
  expect(feed.value.map((i) => i.summary)).toEqual(['B'])
  await registry.dispose()
})
