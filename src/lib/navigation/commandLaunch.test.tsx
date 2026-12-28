import { deferOperation } from '@src/lib/commands/operation'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { useLaunchEffects } from '@src/lib/navigation/useLaunchEffects'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  commandSystemService,
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import { act, render, waitFor } from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
import { StrictMode } from 'react'
import { expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({ useApp: vi.fn() }))
vi.mock('@src/lib/boot', () => app)

function Launch() {
  useLaunchEffects()
  return null
}

it.each(['ready', 'late', 'left project', 'superseded'] as const)(
  'runs a command link only in the visit that consumes its arguments (%s)',
  async (scenario) => {
    const registry = new Registry()
    const service = createNavigationService()
    const commands = slot([])
    const submit = vi.fn()
    const item = provideCommand({
      name: 'label',
      groupId: 'test',
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      args: { text: { inputType: 'string', skip: true, required: true } },
      operation: deferOperation(submit),
    })
    const cleanup = Promise.withResolvers<undefined>()
    const loading = vi.fn(() => cleanup.promise)
    const state = { workspaceTabId: 'part' }
    const router = testNavigation(
      [
        {
          path: '/project/part',
          element: (
            <StrictMode>
              <Launch />
            </StrictMode>
          ),
          loader: ({ url }) =>
            url.searchParams.has('cmd') ? undefined : loading(),
        },
        { path: '/home' },
      ],
      {
        initialEntries: [
          '/home',
          {
            pathname: '/project/part',
            search:
              '?cmd=label&groupId=test&text=A%2520B&workspace=design&file=part.kcl&ui.panel=tree',
            state,
            hash: '#field',
          },
        ],
      }
    )
    try {
      await registry.configure([
        commandsExtension,
        commands,
        provide(routerService, service),
        provideWasmPromise(() => Promise.resolve({} as ModuleType)),
      ])
      app.useApp.mockReturnValue({
        registry,
        commands: registry.required(commandSystemService),
        auth: { useAuthState: () => ({ matches: () => true }) },
      })
      if (scenario === 'ready' || scenario === 'superseded')
        await registry.replace(commands, [item])
      render(<TestView router={router} service={service} />)
      await waitFor(() => expect(loading).toHaveBeenCalledOnce())
      expect(submit).not.toHaveBeenCalled()
      if (scenario === 'superseded') await act(() => router.navigate('/home'))
      await act(async () => {
        cleanup.resolve(undefined)
        await cleanup.promise
      })
      if (scenario !== 'superseded') {
        expect(router.entry).toMatchObject({
          pathname: '/project/part',
          search: '?workspace=design&file=part.kcl&ui.panel=tree',
          hash: '#field',
          state,
        })
        expect(router.action).toBe('REPLACE')
      }
      if (scenario === 'left project') await act(() => router.navigate('/home'))
      if (scenario === 'late' || scenario === 'left project')
        await act(async () => {
          await registry.replace(commands, [item])
        })
      if (scenario === 'ready' || scenario === 'late') {
        await waitFor(() =>
          expect(submit).toHaveBeenCalledExactlyOnceWith({ text: 'A B' })
        )
        await act(() => router.navigate(-1))
        expect(router.entry.pathname).toBe('/home')
      } else expect(submit).not.toHaveBeenCalled()
    } finally {
      router.dispose()
      await registry.dispose()
    }
  }
)
