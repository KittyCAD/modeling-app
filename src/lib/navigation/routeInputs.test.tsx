import { act, render } from '@testing-library/react'
import { StrictMode, useEffect } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'

it('delivers a prompt once across Areas and retains the current visit when cleaning up', async () => {
  const received = vi.fn()
  function Area() {
    const launch = useLaunchRequest()
    useEffect(() => {
      if (launch?.request.kind === 'prompt' && launch.consume())
        received(launch.request.prompt)
    }, [launch])
    return null
  }
  const state = { workspaceTabId: 'draft' }
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <StrictMode>
            <Area />
            <Area />
          </StrictMode>
        ),
      },
    ],
    {
      initialEntries: [
        '/home',
        {
          pathname: '/project/a',
          search: '?file=part.kcl&zookeeper-prompt=hello',
          hash: '#field',
          state,
        },
      ],
    }
  )
  render(<RouterProvider router={router} />)
  expect(received).toHaveBeenCalledExactlyOnceWith('hello')
  expect(router.state.location).toMatchObject({
    pathname: '/project/a',
    search: '?file=part.kcl',
    hash: '#field',
    state,
  })
  await act(() => router.navigate(-1))
  expect(router.state.location.pathname).toBe('/home')
  router.dispose()
})

it('ignores an import that finishes after a different project was selected', async () => {
  const completed = Promise.withResolvers<string>()
  function Import() {
    const launch = useLaunchRequest()
    useEffect(() => {
      if (launch?.request.kind === 'project')
        void completed.promise.then((projectId) =>
          launch.open({ type: 'cloud', projectId })
        )
    }, [launch])
    return null
  }
  const router = createMemoryRouter([{ path: '*', element: <Import /> }], {
    initialEntries: ['/home?project-id=shared'],
  })
  render(<RouterProvider router={router} />)
  await act(() => router.navigate('/project/next'))
  await act(async () => {
    completed.resolve('late')
    await completed.promise
  })
  expect(router.state.location.pathname).toBe('/project/next')
  router.dispose()
})
