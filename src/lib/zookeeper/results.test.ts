import { afterEach, expect, it, vi } from 'vitest'
import {
  getZookeeperAttachmentKey,
  transfers,
} from '@src/lib/zookeeper/results'

const ref = { prompt_id: 'prompt', seq: 1, index: 0 }
const key = getZookeeperAttachmentKey(ref)
const file = {
  name: 'plot.png',
  mimetype: 'image/png',
  data: [42],
  attachment_ref: ref,
}

function setup() {
  vi.useFakeTimers()
  const send = vi.fn()
  const downloads = transfers(
    () => ({ readyState: 1, send }) as unknown as WebSocket
  )
  return { downloads, send }
}

afterEach(() => {
  vi.useRealTimers()
})

it('keeps the server explanation on the affected attachment and allows retry', () => {
  const { downloads } = setup()
  const other = { ...ref, index: 1 }
  downloads.fetch(ref)
  downloads.fetch(other)
  downloads.receive({
    attachments_error: {
      prompt_id: ref.prompt_id,
      seq: ref.seq,
      indices: [0],
      detail: 'The preview expired.',
    },
  })
  expect(downloads.states.peek()[key]).toEqual({
    status: 'error',
    message: 'The preview expired.',
  })
  expect(downloads.states.peek()[getZookeeperAttachmentKey(other)].status).toBe(
    'loading'
  )
  downloads.index({ asset: ref })
  downloads.fetch(ref)
  downloads.receive({
    attachment_by_id_error: {
      attachment_id: 'asset',
      detail: 'Try again later.',
    },
  })
  expect(downloads.states.peek()[key]).toEqual({
    status: 'error',
    message: 'Try again later.',
  })
  downloads.reset()
})

it.each(['success', 'error'])(
  'ignores a late positional %s when retrying by attachment ID',
  (outcome) => {
    const { downloads, send } = setup()
    downloads.fetch(ref)
    vi.advanceTimersByTime(30000)
    expect(downloads.states.peek()[key].status).toBe('error')
    downloads.index({ asset: ref })
    downloads.fetch(ref)
    expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
      type: 'fetch_attachment_by_id',
      attachment_id: 'asset',
    })
    downloads.receive(
      outcome === 'success'
        ? { attachments: { files: [file] } }
        : { attachments_error: { ...ref, indices: [0], detail: 'Old failure' } }
    )
    expect(downloads.states.peek()[key].status).toBe('loading')
    downloads.receive({ attachment_by_id: { attachment_id: 'asset', file } })
    expect(downloads.states.peek()[key]).toEqual({ status: 'loaded', file })
  }
)

it('cancels pending downloads and forgets ID mappings when leaving a conversation', () => {
  const { downloads, send } = setup()
  downloads.index({ asset: ref })
  downloads.fetch(ref)
  vi.advanceTimersByTime(15000)
  downloads.reset()
  downloads.fetch(ref)
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toMatchObject({
    type: 'fetch_attachments',
    indices: [0],
  })
  downloads.receive({ attachment_by_id: { attachment_id: 'asset', file } })
  vi.advanceTimersByTime(15000)
  expect(downloads.states.peek()[key].status).toBe('loading')
  vi.advanceTimersByTime(15000)
  expect(downloads.states.peek()[key].status).toBe('error')
})
