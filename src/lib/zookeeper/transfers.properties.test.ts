import {
  getZookeeperAttachmentKey,
  transfers,
} from '@src/lib/zookeeper/results'
import fc from 'fast-check'
import { expect, it, vi } from 'vitest'

const delivery = fc.record({
  byId: fc.boolean(),
  outcome: fc.constantFrom('file', 'failure', 'timeout'),
  order: fc.integer({ min: 0, max: 7 }),
})

it('routes mixed delivery and failure frames to the requested files regardless of arrival order', () => {
  vi.useFakeTimers()
  try {
    fc.assert(
      fc.property(
        fc.array(delivery, { minLength: 2, maxLength: 8 }),
        (plan) => {
          const send = vi.fn()
          const downloads = transfers(
            () => ({ readyState: 1, send }) as unknown as WebSocket
          )
          // All eight files have the same name. Adjacent pairs differ in index alone.
          const requests = plan.map((item, i) => ({
            ...item,
            id: `file-${i}`,
            ref: {
              prompt_id: i < 4 ? 'one' : 'two',
              seq: (i >> 1) % 2,
              index: i % 2,
            },
            bytes: [i],
          }))
          for (const { id, ref, byId } of requests) {
            if (byId) {
              downloads.index({ [id]: ref })
            }
            downloads.fetch(ref)
            downloads.fetch(ref)
          }
          expect(send).toHaveBeenCalledTimes(requests.length)
          for (const { id, ref, byId, outcome, bytes } of [...requests].sort(
            (a, b) => a.order - b.order
          )) {
            if (outcome === 'timeout') {
              continue
            }
            const file = {
              name: 'plot.png',
              mimetype: 'image/png',
              data: bytes,
              attachment_ref: ref,
            }
            const success = byId
              ? { attachment_by_id: { attachment_id: id, file } }
              : { attachments: { files: [file] } }
            const error = byId
              ? { attachment_by_id_error: { attachment_id: id, detail: id } }
              : {
                  attachments_error: {
                    ...ref,
                    indices: [ref.index],
                    detail: id,
                  },
                }
            // A duplicate completion cannot overwrite the first terminal result.
            downloads.receive(outcome === 'file' ? success : error)
            downloads.receive(outcome === 'file' ? error : success)
          }
          vi.advanceTimersByTime(30000)
          for (const { ref, outcome, bytes, id } of requests) {
            const result =
              downloads.states.peek()[getZookeeperAttachmentKey(ref)]
            if (outcome === 'file') {
              expect(result).toMatchObject({
                status: 'loaded',
                file: { data: bytes },
              })
            } else if (outcome === 'failure') {
              expect(result).toMatchObject({ status: 'error', message: id })
            } else {
              expect(result.status).toBe('error')
            }
          }
        }
      )
    )
  } finally {
    vi.useRealTimers()
  }
})
