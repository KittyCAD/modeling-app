import { OpenedProject } from '@src/components/OpenedProject'
import { App } from '@src/lib/app'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { routerService } from '@src/registry/contracts/router'
import type * as Layout from '@src/lib/layout'
import type * as Onboarding from '@src/routes/Onboarding/utils'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

let app: App
vi.mock('@src/lib/boot', () => ({
  useApp: () => app,
  useSingletons: () => app.singletons,
}))

// Mount the real file-route shell without starting the Modeling canvas or its selection controls.
vi.mock('@src/registry/extensions/engineScene/SelectionFilterControls', () => ({
  SelectionFilterControls: () => null,
}))
vi.mock('@src/lib/layout', async (original) => ({
  ...(await original<typeof Layout>()),
  LayoutRootNode: () => null,
}))
vi.mock('@src/lib/layout/defaultAreaLibrary', () => ({
  useDefaultAreaLibrary: () => ({}),
}))
vi.mock('@src/lib/layout/defaultActionLibrary', () => ({
  useDefaultActionLibrary: () => ({}),
}))
vi.mock('@src/hooks/useEngineConnectionSubscriptions', () => ({
  useEngineConnectionSubscriptions: () => {},
}))
vi.mock('@src/hooks/useHotKeyListener', () => ({
  useHotKeyListener: () => {},
}))
vi.mock('@src/hooks/useQueryParamEffects', () => ({
  useQueryParamEffects: () => {},
}))
vi.mock('@src/routes/Onboarding/utils', async (original) => ({
  ...(await original<typeof Onboarding>()),
  useApplyRememberedOnboardingWorkflow: () => {},
}))

it('keeps the legacy footer controls and opens Settings in the same file route', async () => {
  const wasm = loadWasm()
  await wasm
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem(wasm)],
  })
  const root = `/tmp/legacy-footer-${crypto.randomUUID()}`
  const file = fsZds.join(root, 'main.kcl')
  const fileRoute = '/file/' + encodeURIComponent(file)
  await app.registryReady
  const router = createMemoryRouter(
    [
      {
        path: '/file/:id',
        element: (
          <>
            <RouterServiceSync router={app.registry.required(routerService)} />
            <OpenedProject />
            <Outlet />
          </>
        ),
        children: [{ path: 'settings', element: <h1>File settings</h1> }],
      },
    ],
    { initialEntries: [fileRoute + '?pool=existing'] }
  )
  try {
    await vi.waitFor(() =>
      expect(app.settings.actor.getSnapshot().matches('idle')).toBe(true)
    )
    await fsZds.mkdir(root, { recursive: true })
    await fsZds.writeFile(file, new TextEncoder().encode('// footer fixture\n'))
    await app.openProject(
      createProjectForTest(root, {
        default_file: file,
        children: [{ name: 'main.kcl', path: file, children: null }],
      })
    )
    const project = app.project
    if (!project) throw new Error('Expected an open project')
    await project.openEditor(file, app.singletons.kclManager)
    render(<RouterProvider router={router} />)

    const footer = within(screen.getByRole('contentinfo'))
    expect(footer.getByTestId('environment-subdomain-bar')).toBeVisible()
    fireEvent.click(footer.getByRole('button', { name: /Help and resources/ }))
    expect(footer.getByRole('link', { name: 'Report a bug' })).toBeVisible()
    fireEvent.click(footer.getByRole('button', { name: 'Keyboard shortcuts' }))
    expect(
      await screen.findByRole('heading', { name: 'File settings' })
    ).toBeVisible()
    expect(router.state.location.pathname).toBe(fileRoute + '/settings')
    expect(router.state.location.search).toBe('?tab=keybindings')
    expect(app.project).toBe(project)
    await act(() => router.navigate(-1))
    fireEvent.click(footer.getByTestId('settings-link'))
    expect(
      await screen.findByRole('heading', { name: 'File settings' })
    ).toBeVisible()
    expect(router.state.location.pathname).toBe(fileRoute + '/settings')
    expect(
      Object.fromEntries(new URLSearchParams(router.state.location.search))
    ).toEqual({
      pool: 'existing',
      tab: 'project',
    })
    expect(app.project).toBe(project)
  } finally {
    cleanup()
    router.dispose()
    app.closeProject()
    await fsZds.rm(root, { recursive: true, force: true })
    await app.disposeAsync()
  }
})
