import { ShareProjectButton } from '@src/lib/cloudProjects/ShareProjectButton'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it.each([
  { projectType: 'local', canEdit: false },
  { projectType: 'personal', canEdit: true },
  { projectType: 'organization', canEdit: true },
  { projectType: 'organization', canEdit: false },
] as const)(
  'offers Move under Library for editable cloud projects ($projectType, editable=$canEdit)',
  async ({ projectType, canEdit }) => {
    const isCloud = projectType !== 'local'
    const projectId = 'project-id'
    const open = vi.fn(() => document.activeElement)
    const getMoveAction = vi.fn(() => open)
    const view = render(
      <ShareProjectButton
        projectKey={projectId}
        organization={{ id: 'organization' }}
        getLibraryTitle={() => undefined}
        getMoveAction={getMoveAction}
        sharing={
          isCloud
            ? {
                projectId,
                url: 'https://app.test/project/project-id',
                getProjectSharingInfo: async () => ({
                  access: {
                    scope:
                      projectType === 'organization'
                        ? 'organization'
                        : 'personal',
                    can_edit: canEdit,
                    can_delete: false,
                    can_manage_organization: false,
                    organization_id:
                      projectType === 'organization'
                        ? 'organization'
                        : undefined,
                  },
                  libraryId: undefined,
                }),
              }
            : undefined
        }
      />
    )

    const share = screen.getByRole('button', { name: 'Share' })
    fireEvent.click(share)
    const dialog = screen.getByRole('dialog', { name: 'Share project' })
    if (isCloud && canEdit) {
      const library = await within(dialog).findByRole('region', {
        name: 'Library',
      })
      const move = within(library).getByRole('button', {
        name: /Move project/,
      })
      expect(getMoveAction).toHaveBeenCalledWith(projectId)
      move.focus()
      fireEvent.click(move)
      expect(open).toHaveReturnedWith(share)
      expect(dialog).not.toBeInTheDocument()
    } else {
      if (isCloud) await within(dialog).findByText('Can view')
      expect(
        within(dialog).queryByRole('button', { name: /Move project/ })
      ).toBeNull()
      expect(getMoveAction).not.toHaveBeenCalled()
    }
    view.unmount()
  }
)
