import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { projectLaunch } from '@src/lib/cloudProjects/registry/launch'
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

it('ignores an import that finishes after a different project was selected', async () => {
  const completed = Promise.withResolvers<string>()
  function Import() {
    const launch = useLaunchRequest(projectLaunch)
    useEffect(() => {
      if (launch)
        void completed.promise.then((projectId) =>
          launch.open({ type: 'cloud', projectId })
        )
    }, [launch])
    return null
  }
  const router = testNavigation([{ path: '*', element: <Import /> }], {
    initialEntries: ['/home?project-id=shared'],
  })
  render(<TestView router={router} />)
  await act(() => router.navigate('/project/next'))
  await act(async () => {
    completed.resolve('late')
    await completed.promise
  })
  expect(router.entry.pathname).toBe('/project/next')
  router.dispose()
})
