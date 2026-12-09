import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { App } from '@src/lib/app'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { routerService } from '@src/registry/contracts/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

let app: App
vi.mock('@src/lib/boot', () => ({
  useApp: () => app,
  useSingletons: () => app.singletons,
}))
let wasm: ReturnType<typeof loadWasm>
beforeAll(async () => {
  wasm = loadWasm()
  await wasm
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(async () => {
  cleanup()
  await app?.disposeAsync()
})

it.each(['logo', 'menu'] as const)(
  'opens the legacy header and navigates Home via the %s',
  async (via) => {
    app = App.fromProvided({
      registryOverrides: [createTestWasmRegistryItem(wasm)],
    })
    await vi.waitFor(() =>
      expect(app.settings.actor.getSnapshot().matches('idle')).toBe(true)
    )
    await app.registryReady
    const path = `/tmp/header-regression-${crypto.randomUUID()}`
    await fsZds.mkdir(path, { recursive: true })
    await fsZds.writeFile(
      fsZds.join(path, 'main.kcl'),
      new TextEncoder().encode('// header regression\n')
    )
    try {
      const project = await app.openProject(
        createProjectForTest(path, {
          default_file: fsZds.join(path, 'main.kcl'),
          children: [
            {
              name: 'main.kcl',
              path: fsZds.join(path, 'main.kcl'),
              children: null,
            },
          ],
        })
      )
      await project.openEditor(
        fsZds.join(path, 'main.kcl'),
        app.singletons.kclManager,
        undefined,
        true,
        undefined,
        { deferModeling: true }
      )
      const resetEditor = vi.spyOn(
        app.singletons.kclManager,
        'resetForFileSwitch'
      )
      const router = createMemoryRouter(
        [
          {
            element: (
              <>
                <RouterServiceSync
                  router={app.registry.required(routerService)}
                />
                <Outlet />
              </>
            ),
            children: [
              {
                path: '/file/:id',
                element: <AppHeader enableMenu nativeFileMenuCreated={false} />,
              },
              {
                path: '/home',
                element: (
                  <>
                    <AppHeader nativeFileMenuCreated={false} />
                    <div>Project library</div>
                  </>
                ),
              },
            ],
          },
        ],
        { initialEntries: ['/file/project'] }
      )
      render(<RouterProvider router={router} />)
      expect(screen.getByTestId('app-header-undo-redo')).toBeVisible()
      fireEvent.click(screen.getByTestId('project-sidebar-toggle'))
      expect(await screen.findByText('Project settings')).toBeVisible()
      fireEvent.click(
        via === 'logo'
          ? screen.getByTestId('app-logo')
          : screen.getByRole('button', { name: 'Go to Home' })
      )
      expect(await screen.findByText('Project library')).toBeVisible()
      expect(resetEditor).toHaveBeenCalledOnce()
      fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
      expect(resetEditor).toHaveBeenCalledOnce()
      expect(
        screen.queryByTestId('project-sidebar-toggle')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('app-header-undo-redo')
      ).not.toBeInTheDocument()
    } finally {
      app.closeProject()
      await fsZds.rm(path, { recursive: true, force: true })
    }
  }
)
