import { signal } from '@preact/signals-core'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import shareProject from '@src/lib/cloudProjects/registry/shareProject'
import type { ZDSProject } from '@src/lib/projectSession'
import {
  projectSessionService,
  type ProjectSessionService as NextProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import {
  routerService,
  type RouterRegistryService,
} from '@src/registry/contracts/router'
import {
  runtimeService,
  type RuntimeRegistryService,
} from '@src/registry/contracts/runtime'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

it.each(['/file/part.kcl', '/project/bracket'])(
  'shares the open cloud project on %s and hides Share on Home',
  async (pathname) => {
    const registry = new Registry()
    const location = signal({
      pathname,
      search: '',
      hash: '',
      state: null,
      key: 'test',
    })
    const cloudPath = '/__zoo_cloud__/bracket'
    const moveProject = vi.fn()
    await registry.configure([
      shareProject((id) => (id === 'bracket' ? moveProject : undefined)),
      provide(authService, {
        isLoggedIn: signal(true),
        user: signal({ id: 'user' }),
        organization: { current: signal({ id: 'team', name: 'Design team' }) },
      } as unknown as AuthRegistryService),
      provide(routerService, { location } as RouterRegistryService),
      provide(runtimeService, {
        current: signal({ appUrl: 'https://app.zoo.dev' }),
      } as RuntimeRegistryService),
      provide(cloudStorageService, {
        pathFor: () => cloudPath,
        getProjectSharingInfo: async () => ({
          access: { scope: 'personal', can_edit: true },
          libraryId: undefined,
        }),
      } as unknown as CloudStorageService),
      ...(pathname.startsWith('/file/')
        ? [
            provide(projectSession, {
              project: signal({
                projectIORefSignal: signal({
                  path: cloudPath,
                  cloudProjectId: 'bracket',
                }),
              } as ZDSProject),
            } as ProjectSessionService),
          ]
        : [
            provide(projectSessionService, {
              currentProject: signal({
                storage: { type: 'cloud', projectId: 'bracket' },
              } as Project),
            } as NextProjectSessionService),
          ]),
    ])
    const [{ Component }] = registry.get(appHeaderEndItemsFacet)
    const view = render(<Component className="" />)
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Share' }))
      expect(
        await screen.findByRole('dialog', { name: 'Share project' })
      ).toBeVisible()
      expect(screen.getByRole('textbox', { name: 'Project link' })).toHaveValue(
        'https://app.zoo.dev/project/bracket'
      )
      expect(await screen.findByText('Project owner')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: /Move project/ }))
      expect(moveProject).toHaveBeenCalledOnce()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      act(() => {
        location.value = { ...location.value, pathname: '/' }
      })
      expect(
        screen.queryByRole('button', { name: 'Share' })
      ).not.toBeInTheDocument()
    } finally {
      view.unmount()
      await registry.dispose()
    }
  }
)
