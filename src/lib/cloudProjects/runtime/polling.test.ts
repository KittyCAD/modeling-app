import { createProjectPoller } from '@src/lib/cloudProjects/runtime/polling'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
  const check = vi.fn(async () => false)
  const onError = vi.fn()
  const poller = createProjectPoller({ check, onError })
  poller.setEnabled(true)
  return { poller, check, onError }
}

describe('cloud project polling', () => {
  it.each(['unchanged', 'changed', 'failed'])(
    'waits for a new request after the check returns %s',
    async (response) => {
      const { check, poller } = setup()
      if (response === 'failed')
        check.mockRejectedValueOnce(new Error('Offline'))
      else check.mockResolvedValueOnce(response === 'changed')
      await vi.advanceTimersByTimeAsync(600_000)
      expect(check).toHaveBeenCalledOnce()
      poller.checkNow()
      await vi.advanceTimersByTimeAsync(600_000)
      expect(check).toHaveBeenCalledTimes(2)
      poller.dispose()
    }
  )

  it('coalesces immediate checks during an outstanding request', async () => {
    const { check, poller } = setup()
    const gate = Promise.withResolvers<boolean>()
    check.mockReturnValueOnce(gate.promise)
    await vi.advanceTimersByTimeAsync(0)
    poller.checkNow()
    poller.checkNow()
    await vi.advanceTimersByTimeAsync(200)
    expect(check).toHaveBeenCalledOnce()
    gate.resolve(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(2)
    poller.dispose()
  })

  it('pauses while disabled, checks on return, and cannot restart after disposal', async () => {
    const { check, poller } = setup()
    await vi.advanceTimersByTimeAsync(0)
    poller.setEnabled(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(check).toHaveBeenCalledOnce()
    poller.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(2)
    poller.dispose()
    poller.checkNow()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it.each(['success', 'failure'] as const)(
    'stays paused when a seven-second probe finishes with %s while disabled',
    async (outcome) => {
      const { check, poller, onError } = setup()
      const gate = Promise.withResolvers<boolean>()
      const failure = new Error('Connection lost')
      check.mockReturnValueOnce(gate.promise)
      await vi.advanceTimersByTimeAsync(0)
      expect(check).toHaveBeenCalledOnce()
      poller.setEnabled(false)
      await vi.advanceTimersByTimeAsync(7_000)
      if (outcome === 'success') gate.resolve(false)
      else gate.reject(failure)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(check).toHaveBeenCalledOnce()
      expect(onError.mock.calls).toEqual(
        outcome === 'failure' ? [[failure]] : []
      )
      poller.setEnabled(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(check).toHaveBeenCalledTimes(2)
      poller.dispose()
    }
  )

  it('honors Retry-After when another check is requested', async () => {
    const { check, poller, onError } = setup()
    const error = Object.assign(new Error('Rate limited'), {
      retryAfterMs: 60_000,
    })
    check.mockRejectedValueOnce(error)
    await vi.advanceTimersByTimeAsync(0)
    poller.checkNow()
    poller.setEnabled(false)
    poller.setEnabled(true)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(check).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(error)
    await vi.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(2)
    poller.dispose()
  })
})
