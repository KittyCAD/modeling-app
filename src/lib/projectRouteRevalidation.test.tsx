import {
  testNavigation,
  TestView,
  TestDialog,
} from '@src/test-setup/navigation'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import type { LoadInput } from '@src/lib/navigation/navigation'
import { afterEach, describe, expect, it, vi } from 'vitest'

function EditorRoute() {
  const fileId = useNavigation().entry.pathname
  const [draft, setDraft] = useState('saved code')
  return (
    <>
      <h1>{fileId}</h1>
      <label>
        Editor draft
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <TestDialog />
    </>
  )
}

const routers = new Set<ReturnType<typeof testNavigation>>()
afterEach(() => {
  for (const router of routers) router.dispose()
  routers.clear()
})

async function openEditor(initialEntry = '/local/main.kcl') {
  const loader = vi.fn(({ params }: LoadInput) => ({
    fileId: params.id ?? '',
  }))
  const router = testNavigation(
    [
      {
        path: '/local/:id',
        loader,
        element: <EditorRoute />,
        dialogs: {
          '/settings': <h2>Settings</h2>,
          '/telemetry': <h2>Telemetry</h2>,
        },
      },
    ],
    { initialEntries: [initialEntry] }
  )
  routers.add(router)
  render(<TestView router={router} />)
  const input = await screen.findByRole('textbox', { name: 'Editor draft' })
  fireEvent.change(input, { target: { value: 'unsaved code' } })
  expect(loader).toHaveBeenCalledTimes(1)
  return { router, loader, input }
}

describe('project route Settings revalidation', () => {
  it.each(['main.kcl', encodeURIComponent('/projects/model/main.kcl')])(
    'preserves the mounted editor and unsaved code across Settings navigation for %s',
    async (fileId) => {
      const fileUrl = `/local/${fileId}`
      const { router, loader, input } = await openEditor(fileUrl)
      for (const destination of [
        `${fileUrl}/settings?tab=user`,
        `${fileUrl}/settings?tab=project`,
        `${fileUrl}/settings?tab=keybindings#modeling.cameraProjection`,
        `${fileUrl}/settings?tab=plugins`,
        `${fileUrl}/settings#settings-about`,
        `${fileUrl}/settings`,
        fileUrl,
      ]) {
        await act(() => router.navigate(destination))
        expect(
          router.entry.pathname + router.entry.search + router.entry.hash
        ).toBe(destination)
        expect(loader).toHaveBeenCalledTimes(1)
        expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(
          input
        )
        expect(input).toHaveValue('unsaved code')
      }
    }
  )

  it('retains unchanged non-Settings query values while tabs change', async () => {
    const { router, loader } = await openEditor(
      '/local/main.kcl?pool=existing&name=part'
    )
    await act(() =>
      router.navigate(
        '/local/main.kcl/settings?name=part&tab=user&pool=existing'
      )
    )
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it.each([
    '/local/other.kcl/settings?tab=user',
    `/local/${encodeURIComponent('/projects/other/main.kcl')}/settings?tab=user`,
  ])('loads real file/project navigation to %s', async (destination) => {
    const { router, loader } = await openEditor(
      '/local/main.kcl/settings?tab=user'
    )
    await act(() => router.navigate(destination))
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it.each([
    'project-id=shared-project',
    'create-file&name=imported.kcl&code=program',
    'cmd=Import&groupId=projects',
    'pool=different',
    'zookeeper-prompt=make+a+box',
    'unknown-intent=keep-default-behavior',
  ])('keeps default loading for changed query intent %s', async (query) => {
    const { router, loader } = await openEditor(
      '/local/main.kcl/settings?tab=user'
    )
    await act(() =>
      router.navigate(`/local/main.kcl/settings?tab=project&${query}`)
    )
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('retains the project when switching dialogs', async () => {
    const { router, loader } = await openEditor(
      '/local/main.kcl/settings?tab=user'
    )
    await act(() => router.navigate('/local/main.kcl/telemetry'))
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('reloads explicit revalidation', async () => {
    const { router, loader } = await openEditor(
      '/local/main.kcl/settings?tab=user'
    )
    await act(() => router.refresh())
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2))
  })

  it('reloads manual navigation to the same Settings URL', async () => {
    const url = '/local/main.kcl/settings?tab=user'
    const { router, loader } = await openEditor(url)
    await act(() => router.navigate(url))
    expect(loader).toHaveBeenCalledTimes(2)
  })
})
