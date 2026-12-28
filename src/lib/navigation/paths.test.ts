import { projectRoute } from '@src/lib/navigation/paths'
import { describe, expect, it } from 'vitest'

describe('projectRoute', () => {
  it('preserves a local directory even when its name resembles a cloud mount', () => {
    expect(
      projectRoute({ type: 'local', path: '/__zoo_cloud__/Offline worker' })
    ).toBe('/local/%2F__zoo_cloud__%2FOffline%20worker')
  })
  it('encodes the cloud API ID as one URL segment', () => {
    expect(projectRoute({ type: 'cloud', projectId: 'model #1' })).toBe(
      '/project/model%20%231'
    )
  })
})
