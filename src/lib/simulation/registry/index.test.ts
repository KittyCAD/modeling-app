import { it, expect, vi } from 'vitest'
import { Registry, provide, slot } from 'plankton'
import { signal } from '@preact/signals-core'
import simulation from '@src/lib/simulation/registry/contribution'
import { liveActivitiesFacet } from '@src/lib/activity/registry/contract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { turnCommandsFacet } from '@src/lib/clientCommands/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { accountSectionsFacet } from '@src/lib/settings/registry/contract'

it('retires pending consent when Simulation is removed, independently of chat', async () => {
  const registry = new Registry()
  const feature = slot([simulation], 'simulation')
  await registry.configure([
    feature,
    provide(authService, {
      user: signal({ id: 'me' }),
    } as unknown as AuthRegistryService),
  ])
  try {
    expect(registry.get(accountSectionsFacet).map((s) => s.id)).toEqual([
      'simulations',
    ])
    const command = registry
      .get(turnCommandsFacet)
      .find((c) => c.command.id === 'simulation.request_consent')
    const turn = new AbortController()
    const opening = {
      signal: turn.signal,
      project: signal({
        contents: { name: 'Part' },
        metadata: { readWriteAccess: true },
      }),
    } as unknown as OpenProjectSession
    const request = {
      opening,
      turn: turn.signal,
      projectId: 'p',
      requestId: 'consent-' + crypto.randomUUID(),
      args: { project_id: 'p' },
      getApiToken: () => 'token',
      isCurrent: () => true,
      confirm: vi.fn(),
    }
    const pending = command?.execute(request)
    expect(
      await command?.execute({
        ...request,
        requestId: 'consent-' + crypto.randomUUID(),
      })
    ).toBeInstanceOf(Error)
    expect(registry.get(liveActivitiesFacet)).toHaveLength(1)
    expect(registry.get(liveActivitiesFacet)[0].scope).toBe(opening)
    await registry.replace(feature, [])
    expect(await pending).toBeInstanceOf(Error)
    expect(registry.get(liveActivitiesFacet)).toEqual([])
    expect(registry.get(accountSectionsFacet)).toEqual([])
    expect(turn.signal.aborted).toBe(false)
  } finally {
    await registry.dispose()
  }
})
