import {
  buildDialogUrl,
  buildDialogReturnUrl,
  PATHS,
} from '@src/lib/routePaths'
import { createProjectShellRoutes } from '@src/lib/projectSession/next/routes'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { Registry } from 'plankton'
import { projectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
// eslint-disable-next-line zds/no-react-router-hooks -- Exercise the dialog route's real relative close navigation.
import { useNavigate, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/routes/Onboarding', () => ({
  OnboardingRootRoute: () => null,
  onboardingRoutes: [],
}))
vi.mock('@src/components/CommandBar/CommandBar', () => ({
  CommandBar: () => null,
}))
vi.mock('@src/components/ErrorPage', () => ({
  ErrorPage: () => <p role="alert">Route failed</p>,
}))
vi.mock('@src/lib/settings/ProjectSettings', () => ({
  ProjectSettings: () => <Dialog name="Settings" />,
}))
vi.mock('@src/routes/Telemetry', () => ({
  Telemetry: () => <Dialog name="Telemetry" />,
}))

vi.mock('@src/lib/projectSession/next/ProjectRoute', () => ({
  ProjectRoute: DraftEditor,
}))

function DraftEditor() {
  const [draft, setDraft] = useState('saved code')
  return (
    <label>
      Editor draft
      <input value={draft} onChange={(event) => setDraft(event.target.value)} />
    </label>
  )
}
function Dialog({ name }: { name: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  return (
    <section role="dialog" aria-label={name}>
      <button
        onClick={() =>
          void navigate(
            buildDialogReturnUrl(
              location.pathname,
              name === 'Settings' ? PATHS.SETTINGS : PATHS.TELEMETRY,
              location.search
            )
          )
        }
      >
        Close {name}
      </button>
    </section>
  )
}

let router: ReturnType<typeof createMemoryRouter> | undefined
afterEach(() => {
  cleanup()
  router?.dispose()
  router = undefined
})

it.each([
  '/project/cloud-id',
  '/local/%2Fprojects%2Fpart',
  '/project/cloud-id?pool=existing',
  '/local/%2Fprojects%2Fpart?pool=existing',
])(
  'retains the editor and loaded project across dialog navigation in %s',
  async (projectUrl) => {
    const initial = new URL(projectUrl, 'https://app.zoo.dev')
    const loader = vi.fn(() => null)
    router = createMemoryRouter(
      createProjectShellRoutes({
        inputs: projectShellInputs(new Registry()),
        project: loader,
        local: loader,
      }),
      { initialEntries: [projectUrl] }
    )
    render(<RouterProvider router={router} />)
    const editor = await screen.findByRole('textbox', { name: 'Editor draft' })
    fireEvent.change(editor, { target: { value: 'unsaved code' } })
    for (const dialog of ['Settings', 'Telemetry']) {
      await act(() =>
        router!.navigate(
          buildDialogUrl(
            initial.pathname,
            dialog === 'Settings' ? PATHS.SETTINGS : PATHS.TELEMETRY,
            initial.search,
            dialog === 'Settings' ? 'user' : undefined
          )
        )
      )
      expect(screen.getByRole('dialog', { name: dialog })).toBeVisible()
      await act(() => router!.navigate(-1))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await act(() => router!.navigate(1))
      fireEvent.click(screen.getByRole('button', { name: `Close ${dialog}` }))
      await vi.waitFor(() =>
        expect(
          router!.state.location.pathname + router!.state.location.search
        ).toBe(projectUrl)
      )
      expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
      expect(editor).toHaveValue('unsaved code')
      expect(loader).toHaveBeenCalledTimes(1)
    }
    await act(() => router!.revalidate())
    expect(loader).toHaveBeenCalledTimes(2)
    await act(() =>
      router!.navigate(projectUrl.replace(/[^/]+$/, 'other-project'))
    )
    expect(loader).toHaveBeenCalledTimes(3)
  }
)

it.each([
  ['/project/cloud-id/settings?tab=keybindings', 'Settings'],
  ['/project/cloud-id/telemetry', 'Telemetry'],
  ['/local/%2Fprojects%2Fpart/settings?tab=plugins', 'Settings'],
  ['/local/%2Fprojects%2Fpart/telemetry', 'Telemetry'],
])('opens %s directly and returns to the same project', async (url, dialog) => {
  const loader = vi.fn(() => null)
  router = createMemoryRouter(
    createProjectShellRoutes({
      inputs: projectShellInputs(new Registry()),
      project: loader,
      local: loader,
    }),
    { initialEntries: [url] }
  )
  render(<RouterProvider router={router} />)
  expect(await screen.findByRole('dialog', { name: dialog })).toBeVisible()
  const editor = screen.getByRole('textbox', { name: 'Editor draft' })
  fireEvent.change(editor, { target: { value: 'unsaved code' } })
  fireEvent.click(screen.getByRole('button', { name: `Close ${dialog}` }))
  await vi.waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(router.state.location.pathname).toBe(
    url.replace(/\/(settings|telemetry).*$/, '')
  )
  expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
  expect(editor).toHaveValue('unsaved code')
  expect(loader).toHaveBeenCalledTimes(1)
})
