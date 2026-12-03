import { signal } from '@preact/signals-core'
import { ShareProjectButton } from '@src/components/ShareProjectButton'
import type { App } from '@src/lib/app'
import { shareProjectMoveService } from '@src/lib/cloudProjects/registry/contract'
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
import { fireEvent, render, screen, within } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

it('closes Share before opening the move picker for a local project', async () => {
  const projectPath = '/libraries/Local projects/My project'
  const open = vi.fn(() => document.activeElement)
  const getMoveAction = vi.fn(() => ({ copy: true, open }))
  await using registry = new Registry()
  await registry.configure([
    provide(routerService, {
      location: signal({ pathname: `${PATHS.LOCAL}/project-route` }),
    } as unknown as RouterRegistryService),
    provide(authService, {
      isLoggedIn: signal(true),
      user: signal({ id: 'user' }),
      organization: { current: signal({ id: 'organization' }) },
    } as unknown as AuthRegistryService),
    provide(projectSessionService, {
      currentProject: signal({ contents: { path: projectPath } }),
    } as unknown as ProjectSessionService),
    provide(shareProjectMoveService, { getMoveAction }),
  ])
  const app = { registry, projectSignal: signal(undefined) } as unknown as App
  const view = render(<ShareProjectButton app={app} className="" />)

  const share = screen.getByRole('button', { name: 'Share' })
  fireEvent.click(share)
  const dialog = screen.getByRole('dialog', { name: 'Share project' })
  expect(getMoveAction).toHaveBeenCalledWith(projectPath)
  expect(dialog).toHaveTextContent(
    'Copy this project to an organization library'
  )
  expect(dialog).toHaveTextContent(
    'The original stays in place and the copy has a new link.'
  )

  const move = within(dialog).getByRole('button', { name: /Move project/ })
  move.focus()
  expect(move).toHaveFocus()
  fireEvent.click(move)
  expect(open).toHaveBeenCalledOnce()
  expect(open).toHaveReturnedWith(share)
  expect(dialog).not.toBeInTheDocument()
  view.unmount()
})
