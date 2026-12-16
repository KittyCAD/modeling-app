import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { Signal } from '@src/lib/signal'
import { linkCameras } from '@src/lib/kcl/modeling/engineComparison'
import { createTestKclScene } from '@src/lib/kcl/testFixtures'

it('links cameras in either direction without echoing restored poses', async () => {
  const driver = signal<0 | 1>(0)
  const cameras = [createTestKclScene(), createTestKclScene()] as const
  const events = [new Signal(), new Signal()]
  const [left, right] = cameras
  vi.mocked(left.restoreCamera).mockImplementation(async () =>
    events[0].dispatch()
  )
  vi.mocked(right.restoreCamera).mockImplementation(async () =>
    events[1].dispatch()
  )
  const stop = linkCameras(
    cameras,
    (index, change) => events[index].add(change),
    driver
  )
  expect(right.restoreCamera).toHaveBeenCalledWith(left.snapshotCamera())
  expect(left.restoreCamera).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(right.restoreCamera).toHaveBeenCalledOnce())
  driver.value = 1
  events[1].dispatch()
  await vi.waitFor(() => expect(left.restoreCamera).toHaveBeenCalledOnce())
  expect(right.restoreCamera).toHaveBeenCalledOnce()
  stop()
  events[1].dispatch()
  expect(left.restoreCamera).toHaveBeenCalledOnce()
})

it('sends only the latest pending camera position after a slow update', async () => {
  const left = createTestKclScene()
  const right = createTestKclScene()
  const events = [new Signal(), new Signal()]
  const pending = Promise.withResolvers<undefined>()
  vi.mocked(right.restoreCamera).mockReturnValueOnce(pending.promise)
  const stop = linkCameras(
    [left, right],
    (i, fn) => events[i].add(fn),
    signal<0 | 1>(0)
  )
  for (const eye_offset of [40, 50, 60]) {
    vi.mocked(left.snapshotCamera).mockReturnValue({
      ...left.snapshotCamera(),
      eye_offset,
    })
    events[0].dispatch()
  }
  expect(right.restoreCamera).toHaveBeenCalledOnce()
  pending.resolve(undefined)
  await vi.waitFor(() => expect(right.restoreCamera).toHaveBeenCalledTimes(2))
  expect(right.restoreCamera).toHaveBeenLastCalledWith(
    expect.objectContaining({ eye_offset: 60 })
  )
  stop()
})
