import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import {
  testNavigation,
  TestView,
  TestDialog,
} from '@src/test-setup/navigation'
import { Telemetry } from '@src/routes/Telemetry'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

let router: ReturnType<typeof testNavigation> | undefined
afterEach(() => {
  cleanup()
  router?.dispose()
  router = undefined
})

it.each(
  ['/local/legacy', '/local/%2Fprojects%2Fpart', '/project/cloud-id'].flatMap(
    (base) => ['button', 'Escape'].map((method) => ({ base, method }))
  )
)(
  'closes Telemetry with $method under $base without replacing the project',
  async ({ base, method }) => {
    const loader = vi.fn()
    router = testNavigation(
      [
        {
          scope: projectScope,
          element: (
            <>
              <input aria-label="Editor draft" defaultValue="unsaved code" />
              <TestDialog />
            </>
          ),
          dialogs: { telemetry: <Telemetry /> },
        },
      ],
      {
        loadProject: loader,
        initialEntries: [`${base}/telemetry?pool=existing`],
      }
    )
    render(<TestView router={router} />)
    const editor = await screen.findByRole('textbox', {
      name: 'Editor draft',
      hidden: true,
    })
    expect(
      await screen.findByRole('heading', { name: 'Telemetry' })
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Startup Performance' })
    ).toBeVisible()
    const user = userEvent.setup()
    if (method === 'Escape') await user.keyboard('{Escape}')
    else await user.click(screen.getByTestId('settings-close-button'))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(router.entry.pathname + router.entry.search).toBe(
      `${base}?pool=existing`
    )
    expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
    expect(editor).toHaveValue('unsaved code')
    expect(loader).toHaveBeenCalledTimes(1)
  }
)
