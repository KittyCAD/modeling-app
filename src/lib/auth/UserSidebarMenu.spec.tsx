import { TestNavigation } from '@src/test-setup/navigation'
import type { UserResponse } from '@kittycad/lib'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import UserSidebarMenu from '@src/lib/auth/UserSidebarMenu'
import * as desktop from '@src/lib/isDesktop'
import { describe, expect, test, vi } from 'vitest'

const actions = {
  onOpenSettings: vi.fn(),
  onSignOut: vi.fn(),
  onOpenAccount: vi.fn(),
  onSignOutAll: vi.fn(),
}

describe('UserSidebarMenu tests', () => {
  test.each(['web', 'desktop'])(
    'shows the correct app action on %s',
    (platform) => {
      using detect = vi.spyOn(desktop, 'isDesktop')
      detect.mockReturnValue(platform === 'desktop')
      render(<UserSidebarMenu {...actions} />)
      fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
      const link = screen.queryByRole('link', { name: 'Download desktop app' })
      if (platform === 'desktop') {
        expect(link).toBeNull()
        expect(
          screen.getByRole('button', { name: 'Check for updates' })
        ).toBeVisible()
      } else {
        expect(link).toHaveAttribute(
          'href',
          expect.stringContaining('/design-studio/download')
        )
      }
    }
  )

  test("Renders user's name and email if available", async () => {
    const userWellFormed: UserResponse = {
      id: '8675309',
      name: 'Test User',
      email: 'kittycad.sidebar.test@example.com',
      image: 'https://placekitten.com/200/200',
      is_onboarded: false,
      created_at: 'yesteryear',
      updated_at: 'today',
      company: 'Test Company',
      discord: 'Test User#1234',
      github: 'testuser',
      phone: '555-555-5555',
      first_name: 'Test',
      last_name: 'User',
      can_train_on_data: false,
      is_service_account: false,
      deletion_scheduled: false,
    }

    render(
      <TestWrap>
        <UserSidebarMenu {...actions} user={userWellFormed} />
      </TestWrap>
    )

    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))

    await waitFor(() => {
      expect(screen.getByTestId('username')).toHaveTextContent(
        userWellFormed.name || ''
      )
    })
    await waitFor(() => {
      expect(screen.getByTestId('email')).toHaveTextContent(
        userWellFormed.email ?? ''
      )
    })
  })

  test("Renders just the user's email if no name is available", async () => {
    const userNoName: UserResponse = {
      id: '8675309',
      email: 'kittycad.sidebar.test@example.com',
      image: 'https://placekitten.com/200/200',
      created_at: 'yesteryear',
      is_onboarded: false,
      updated_at: 'today',
      company: 'Test Company',
      discord: 'Test User#1234',
      github: 'testuser',
      phone: '555-555-5555',
      first_name: '',
      last_name: '',
      name: '',
      can_train_on_data: false,
      is_service_account: false,
      deletion_scheduled: false,
    }

    render(
      <TestWrap>
        <UserSidebarMenu {...actions} user={userNoName} />
      </TestWrap>
    )

    fireEvent.click(screen.getByTestId('user-sidebar-toggle'))

    await waitFor(() => {
      expect(screen.getByTestId('username')).toHaveTextContent(
        userNoName.email ?? ''
      )
    })
  })

  test('Renders a menu button if no user avatar is available', async () => {
    const userNoAvatar: UserResponse = {
      id: '8675309',
      name: 'Test User',
      email: 'kittycad.sidebar.test@example.com',
      created_at: 'yesteryear',
      updated_at: 'today',
      is_onboarded: false,
      company: 'Test Company',
      discord: 'Test User#1234',
      github: 'testuser',
      phone: '555-555-5555',
      first_name: 'Test',
      last_name: 'User',
      image: '',
      can_train_on_data: false,
      is_service_account: false,
      deletion_scheduled: false,
    }

    render(
      <TestWrap>
        <UserSidebarMenu {...actions} user={userNoAvatar} />
      </TestWrap>
    )

    await waitFor(() => {
      expect(screen.getByTestId('user-sidebar-toggle')).toHaveTextContent(
        'User menu'
      )
    })
  })
})

function TestWrap({ children }: { children: React.ReactNode }) {
  return (
    <TestNavigation initialEntries={['/local/new']}>{children}</TestNavigation>
  )
}
