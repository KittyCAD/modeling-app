import {
  TestNavigation,
  testNavigation,
  TestView,
} from '@src/test-setup/navigation'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import { ProjectLibrariesSetting } from '@src/lib/projectLibraries/settings/ProjectLibrariesSetting'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'

it('opens Libraries explicitly instead of using the startup workspace', () => {
  const router = testNavigation([{ path: '*' }], {
    initialEntries: ['/home?settings=user'],
  })
  onTestFinished(router.dispose)
  render(
    <TestView router={router}>
      <ProjectLibrariesSetting value={[]} updateValue={vi.fn()} />
    </TestView>
  )
  const link = screen.getByRole('link', {
    name: 'Manage other libraries on Home.',
  })
  expect(link).toHaveAttribute('href', '/')
  fireEvent.click(link)
  expect(router.entry).toMatchObject({
    pathname: '/home',
    search: '?workspace=home.library',
  })
})

it('only edits directory libraries and preserves other saved libraries', () => {
  const local: ProjectLibrarySetting = {
    title: 'Local projects',
    path: '/projects',
    type: 'directory',
  }
  const external: ProjectLibrarySetting = {
    title: 'External projects',
    path: '/provider-cache',
    source: '/designs',
    type: 'external',
  }
  const updateValue = vi.fn()
  render(
    <TestNavigation>
      <ProjectLibrariesSetting
        value={[local, external]}
        updateValue={updateValue}
      />
    </TestNavigation>
  )
  expect(screen.queryByDisplayValue(external.title)).toBeNull()
  expect(screen.getByLabelText('Library type: Directory')).toBeVisible()
  const title = screen.getByDisplayValue(local.title)
  fireEvent.change(title, { target: { value: 'Renamed projects' } })
  fireEvent.blur(title)
  expect(updateValue).toHaveBeenLastCalledWith([
    { ...local, title: 'Renamed projects' },
    external,
  ])
  fireEvent.click(screen.getByTestId('project-library-remove'))
  expect(updateValue).toHaveBeenLastCalledWith([external])
})
