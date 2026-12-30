import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import { act, render } from '@testing-library/react'
import { StrictMode, useEffect } from 'react'
import { expect, it, vi } from 'vitest'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'

it('delivers a prompt once across conversation panes and retains the current visit when cleaning up', async () => {
  const received = vi.fn()
  function ConversationPane() {
    const launch = useLaunchRequest(promptLaunch)
    useEffect(() => {
      if (launch?.consume()) received(launch.request.prompt)
    }, [launch])
    return null
  }
  const state = { workspaceTabId: 'draft' }
  const router = testNavigation(
    [
      {
        path: '*',
        element: (
          <StrictMode>
            <ConversationPane />
            <ConversationPane />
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
  render(<TestView router={router} />)
  expect(received).toHaveBeenCalledExactlyOnceWith('hello')
  expect(router.entry).toMatchObject({
    pathname: '/project/a',
    search: '?file=part.kcl',
    hash: '#field',
    state,
  })
  await act(() => router.navigate(-1))
  expect(router.entry.pathname).toBe('/home')
  router.dispose()
})

it.each(['pending', 'complete'])(
  'ignores a late import while the newer project selection is %s',
  async (phase) => {
    const next = Promise.withResolvers<undefined>()
    const completed = Promise.withResolvers<string>()
    function Import() {
      const launch = useLaunchRequest(fileLaunch)
      useEffect(() => {
        if (launch)
          void completed.promise.then((projectId) =>
            launch.open({ type: 'cloud', projectId })
          )
      }, [launch])
      return null
    }
    const router = testNavigation(
      [
        { path: '/project/next', loader: () => next.promise },
        { path: '*', element: <Import /> },
      ],
      {
        initialEntries: ['/home?create-file&code=YQ%3D%3D'],
      }
    )
    render(<TestView router={router} />)
    let choosing: Promise<void>
    act(() => {
      choosing = Promise.resolve(router.navigate('/project/next'))
    })
    async function finish() {
      next.resolve(undefined)
      await choosing
    }
    if (phase === 'complete') await act(finish)
    await act(async () => {
      completed.resolve('late')
      await completed.promise
    })
    if (phase === 'pending') await act(finish)
    expect(router.entry.pathname).toBe('/project/next')
    router.dispose()
  }
)
