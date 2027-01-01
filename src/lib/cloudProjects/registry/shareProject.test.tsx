import { signal } from '@preact/signals-core'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import shareProject from '@src/lib/cloudProjects/registry/shareProject'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  runtimeService,
  type RuntimeRegistryService,
} from '@src/registry/contracts/runtime'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

it('shares the open cloud project and hides Share on Home', async () => {
  const registry = new Registry()
  const cloudPath = '/__zoo_cloud__/bracket'
  const moveProject = vi.fn()
  await registry.configure([
    shareProject((id) => (id === 'bracket' ? moveProject : undefined)),
    provide(authService, {
      isLoggedIn: signal(true),
      user: signal({ id: 'user' }),
      organization: { current: signal({ id: 'team', name: 'Design team' }) },
    } as unknown as AuthRegistryService),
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
  ])
  const project = signal({
    storage: { type: 'cloud', projectId: 'bracket' },
  } as Project)
  const session = {
    signal: new AbortController().signal,
    project,
  } as OpenProjectSession
  const [{ Component }] = registry.get(appHeaderEndItemsFacet)
  const view = render(
    <ProjectHeaderSessionContext.Provider
      value={{ session, hasValidModel: signal(false) }}
    >
      <Component className="" />
    </ProjectHeaderSessionContext.Provider>
  )
  try {
    const share = screen.getByRole('button', { name: 'Share' })
    expect(share).toHaveClass(
      getActionButtonClasses({ variant: 'ghost', size: 'sm' })
    )
    fireEvent.click(share)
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
    const working = project.peek()
    act(() => {
      project.value = {
        contents: { name: 'Bracket', path: '/tmp/revision', children: [] },
        metadata: { title: 'Bracket', readWriteAccess: false },
        version: {
          origin: { type: 'cloud', projectId: 'bracket' },
          versionId: 'v1',
          label: 'Revision',
          caseSensitive: true,
          signal: session.signal,
        },
      }
    })
    expect(
      screen.queryByRole('button', { name: 'Share' })
    ).not.toBeInTheDocument()
    act(() => {
      project.value = working
    })
    expect(screen.getByRole('button', { name: 'Share' })).toBeVisible()
    view.rerender(<Component className="" />)
    expect(
      screen.queryByRole('button', { name: 'Share' })
    ).not.toBeInTheDocument()
  } finally {
    view.unmount()
    await registry.dispose()
  }
})
