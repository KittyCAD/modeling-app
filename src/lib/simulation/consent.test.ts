import { createSimulationPreferences } from '@src/lib/simulation/simulationPreference'
import { it, vi, expect, afterEach } from 'vitest'
import { simulationConsent } from '@src/lib/simulation/consent'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { signal } from '@preact/signals-core'
afterEach(() => vi.unstubAllGlobals())
it('binds approval to one request in the active project and rechecks permissions', async () => {
  const confirm = vi.fn()
  const command = simulationConsent(
    createSimulationPreferences(),
    new AbortController().signal,
    () => 'me',
    (_id, _opening, offer) => {
      confirm()
      offer.choose('allow_once')
    }
  )
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ version: 1, permission: 'ask' }))
    .mockResolvedValueOnce(Response.json({ version: 1, permission: 'never' }))
  vi.stubGlobal('fetch', fetch)
  const lifetime = new AbortController()
  const request = {
    turn: lifetime.signal,
    projectId: 'local:mine',
    requestId: 'consent-' + crypto.randomUUID(),
    opening: {
      signal: lifetime.signal,
      project: signal({
        contents: { name: 'Mine' },
        metadata: { readWriteAccess: true },
      }),
    } as unknown as OpenProjectSession,
    args: { project_id: 'local:mine' },
    isCurrent: () => true,
    confirm,
    getApiToken: () => 'token',
  }
  expect(
    await command.execute({ ...request, args: { project_id: 'other' } })
  ).toBeInstanceOf(Error)
  expect(confirm).not.toHaveBeenCalled()
  expect(await command.execute(request)).toEqual({ decision: 'allow_once' })
  expect(await command.execute(request)).toBeInstanceOf(Error)
  expect(confirm).toHaveBeenCalledOnce()
  expect(
    await command.execute({
      ...request,
      requestId: 'consent-' + crypto.randomUUID(),
    })
  ).toBeInstanceOf(Error)
  lifetime.abort()
  expect(
    await command.execute({
      ...request,
      requestId: 'consent-' + crypto.randomUUID(),
    })
  ).toBeInstanceOf(Error)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each(['always_allow', 'never'] as const)(
  'records %s only after a versioned save and expires the offer',
  async (decision) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ permission: 'ask', version: 2 }))
      .mockResolvedValueOnce(
        Response.json({ permission: decision, version: 3 })
      )
    vi.stubGlobal('fetch', fetch)
    const receipt = vi.fn()
    const controller = new AbortController()
    const request = {
      turn: controller.signal,
      opening: {
        signal: controller.signal,
        project: signal({
          contents: { name: 'A' },
          metadata: { readWriteAccess: true },
        }),
      } as unknown as OpenProjectSession,
      projectId: 'a',
      args: { project_id: 'a' },
      requestId: 'consent-' + crypto.randomUUID(),
      confirm: vi.fn(),
      isCurrent: () => true,
      getApiToken: () => 'token',
    }
    const command = simulationConsent(
      createSimulationPreferences(),
      new AbortController().signal,
      () => 'me',
      (_id, _opening, offer, signal) => {
        offer.choose(decision)
        expect(signal.aborted).toBe(true)
        offer.choose('allow_once')
      },
      receipt
    )
    expect(await command.execute(request)).toEqual({ decision })
    expect(fetch.mock.calls[1][1].body).toBe(
      JSON.stringify({ permission: decision, version: 2 })
    )
    expect(receipt).toHaveBeenCalledOnce()
    const pending = simulationConsent(
      createSimulationPreferences(),
      new AbortController().signal,
      () => 'me',
      (_id, _opening, offer) => {
        controller.abort()
        offer.choose(decision)
      },
      receipt
    )
    expect(await pending.execute(request)).toBeInstanceOf(Error)
    expect(fetch).toHaveBeenCalledTimes(2)
  }
)
