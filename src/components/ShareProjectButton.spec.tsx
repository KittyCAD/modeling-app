import { signal } from '@preact/signals-core'
import { ShareProjectButton } from '@src/components/ShareProjectButton'
import type { App } from '@src/lib/app'
import {
  cloudStorageService,
  shareProjectMoveService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import {
  projectSessionService,
  type ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/routePaths'
import {
  authService,
  type AuthRegistryService,
} from '@src/registry/contracts/auth'
import {
  routerService,
  type RouterRegistryService,
} from '@src/registry/contracts/router'
import {
  runtimeService,
  type RuntimeRegistryService,
} from '@src/registry/contracts/runtime'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

it.each([
  { projectType: 'local', canEdit: false },
  { projectType: 'personal', canEdit: true },
  { projectType: 'organization', canEdit: true },
  { projectType: 'organization', canEdit: false },
] as const)(
  'offers Move under Library for editable cloud projects ($projectType, editable=$canEdit)',
  async ({ projectType, canEdit }) => {
    const isCloud = projectType !== 'local'
    const projectId = 'project-id'
    const open = vi.fn(() => document.activeElement)
    const getMoveAction = vi.fn(() => open)
    await using registry = new Registry()
    await registry.configure([
      provide(routerService, {
        location: signal({
          pathname: isCloud
            ? `${PATHS.PROJECT}/${projectId}`
            : `${PATHS.LOCAL}/project-route`,
        }),
      } as unknown as RouterRegistryService),
      provide(authService, {
        isLoggedIn: signal(true),
        user: signal({ id: 'user' }),
        organization: { current: signal({ id: 'organization' }) },
      } as unknown as AuthRegistryService),
      provide(projectSessionService, {
        currentProject: signal(
          isCloud
            ? { storage: { type: 'cloud', projectId } }
            : { contents: { path: '/projects/local-project' } }
        ),
      } as unknown as ProjectSessionService),
      provide(runtimeService, {
        current: signal({ appUrl: 'https://app.test' }),
      } as unknown as RuntimeRegistryService),
      provide(cloudStorageService, {
        getProjectSharingInfo: async () => ({
          access: {
            scope: projectType === 'organization' ? 'organization' : 'personal',
            can_edit: canEdit,
            organization_id:
              projectType === 'organization' ? 'organization' : undefined,
          },
        }),
      } as unknown as CloudStorageService),
      provide(shareProjectMoveService, { getMoveAction }),
    ])
    const app = { registry, projectSignal: signal(undefined) } as unknown as App
    const view = render(<ShareProjectButton app={app} className="" />)

    const share = screen.getByRole('button', { name: 'Share' })
    fireEvent.click(share)
    const dialog = screen.getByRole('dialog', { name: 'Share project' })
    if (isCloud && canEdit) {
      const library = await within(dialog).findByRole('region', {
        name: 'Library',
      })
      const move = within(library).getByRole('button', {
        name: /Move project/,
      })
      expect(getMoveAction).toHaveBeenCalledWith(projectId)
      move.focus()
      fireEvent.click(move)
      expect(open).toHaveReturnedWith(share)
      expect(dialog).not.toBeInTheDocument()
    } else {
      if (isCloud) await within(dialog).findByText('Can view')
      expect(
        within(dialog).queryByRole('button', { name: /Move project/ })
      ).toBeNull()
      expect(getMoveAction).not.toHaveBeenCalled()
    }
    view.unmount()
  }
)
