import {
  uploadProject,
  verify,
  clickButton,
  fillField,
  cloudProjectId,
  submittedParts,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { prepareProjectSubmission } from '@src/lib/manufacturing/FactoryAreaSubmissionFixture'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'

it('requires a decision on a retained drawing before moving a project', async () => {
  const { approve, transferProjectToOrganization, writes } =
    await prepareProjectSubmission({ pendingDrawing: true })
  expect(transferProjectToOrganization).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
})

it('explains the ownership change and lets the user cancel before moving the project and requesting one quote', async () => {
  const {
    account,
    approve,
    dialog,
    draft,
    jobs,
    writes,
    transferProjectToOrganization,
    changeProjectLibrary,
    personal: { id, revision },
  } = await prepareProjectSubmission()
  expect(dialog).toHaveTextContent(
    /saved version in a cloud library owned by Prototype Workshop/
  )
  expect(dialog).toHaveTextContent(
    /Prototype Workshop will own the entire project, including all 4 files and all saved versions/
  )
  expect(dialog).toHaveTextContent(/No copy will remain in Personal Cloud/)
  expect(
    within(dialog).getByText(/to keep your project personal/i)
  ).toBeVisible()
  expect(
    within(dialog).getByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeVisible()
  expect(dialog).toHaveTextContent(
    /linked to a manufacturing job.*move it back/
  )
  expect(dialog).toHaveTextContent(/requesting a quote, not placing an order/)
  expect(
    within(dialog).getByRole('combobox', { name: 'Organization library' })
  ).toHaveDisplayValue('Shared Projects')
  clickButton('Cancel', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()
  expect(account.draft.peek()).toBe(draft)
  expect(transferProjectToOrganization).not.toHaveBeenCalled()
  expect(changeProjectLibrary).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)

  clickButton('Edit shipping details')
  expect(screen.getByLabelText('Recipient')).toHaveValue('Person')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(writes()).toHaveLength(0)

  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(transferProjectToOrganization).toHaveBeenCalledExactlyOnceWith(id)
  expect(changeProjectLibrary).toHaveBeenCalledExactlyOnceWith(
    id,
    'shared',
    'moved-metadata'
  )
  expect(account.history.value[0]).toMatchObject({
    projectId: id,
    partCount: 2,
    submittedFile: undefined,
  })
  expect(writes()).toHaveLength(2)
  expect(await submittedParts(jobs())).toMatchObject({
    project_id: id,
    parts: [
      {
        path: 'plate.kcl',
        project_version_id: revision,
        supporting_files: [{ path: 'plate.pdf', project_version_id: revision }],
      },
      { path: 'pin.kcl', project_version_id: revision },
    ],
  })
})

it('requires an organization library choice and retries a failed assignment without moving ownership twice', async () => {
  const {
    approve,
    dialog,
    jobs,
    writes,
    transferProjectToOrganization,
    changeProjectLibrary,
  } = await prepareProjectSubmission({ multiple: true })
  const picker = within(dialog).getByRole('combobox', {
    name: 'Organization library',
  })
  const submit = within(dialog).getByRole('button', { name: 'Move and submit' })
  expect(picker).toHaveValue('')
  expect(submit).toBeDisabled()
  const options = within(picker).getAllByRole<HTMLOptionElement>('option')
  expect(
    options.filter((option) => option.value).map((option) => option.text)
  ).toEqual(['Shared Projects', 'Tooling'])
  fireEvent.change(picker, { target: { value: 'tools' } })
  expect(submit).toBeEnabled()

  changeProjectLibrary.mockRejectedValueOnce(new Error('Assignment failed'))
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Your organization owns the project'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(changeProjectLibrary).toHaveBeenLastCalledWith(
    cloudProjectId,
    'tools',
    'moved-metadata'
  )
  expect(jobs()).toHaveLength(1)
})

it('keeps submission locked if the server does not confirm the chosen library', async () => {
  const { approve, dialog, writes, changeProjectLibrary } =
    await prepareProjectSubmission()
  changeProjectLibrary.mockResolvedValueOnce(undefined)
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'destination library'
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)

  clickButton('Cancel', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  clickButton('Confirm and submit')
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(writes()).toHaveLength(0)
})

it.each(['organization', 'saved version', 'permission', 'session', 'library'])(
  'does not move the project when the %s changes while the dialog is open',
  async (changed) => {
    const {
      approve,
      dialog,
      writes,
      org,
      personal,
      closeProject,
      library,
      transferProjectToOrganization,
    } = await prepareProjectSubmission()
    if (changed === 'organization') org.id = 'another-org'
    if (changed === 'saved version') personal.revision = 'later-save'
    if (changed === 'permission')
      personal.access.can_manage_organization = false
    if (changed === 'library') library.org_id = 'other'
    if (changed === 'session') closeProject()
    await approve()
    expect(await within(dialog).findByRole('alert')).toBeVisible()
    expect(transferProjectToOrganization).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
    expect(
      screen.queryByRole('button', { name: 'Confirm and submit' })
    ).toBeNull()
  }
)

it('keeps a blocked transfer out of checkout and rechecks ownership on retry', async () => {
  const { approve, dialog, writes, moved, transferProjectToOrganization } =
    await prepareProjectSubmission()
  transferProjectToOrganization
    .mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { status: 409 })
    )
    .mockResolvedValueOnce({
      ...moved,
      access: { ...moved.access, organization_id: 'wrong-org' },
    })
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'existing Zoo Manufacturing jobs'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  await waitFor(() =>
    expect(within(dialog).getByRole('alert')).toHaveTextContent('project owner')
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)
})

it('does not submit after closing the project during a move', async () => {
  const {
    approve,
    dialog,
    writes,
    closeProject,
    moved,
    transferProjectToOrganization,
    changeProjectLibrary,
  } = await prepareProjectSubmission()
  const started = Promise.withResolvers<undefined>()
  const completed = Promise.withResolvers<typeof moved>()
  transferProjectToOrganization.mockImplementationOnce(() => {
    started.resolve(undefined)
    return completed.promise
  })
  await approve()
  await started.promise
  expect(
    within(dialog).getByRole('button', { name: /move.*submit/i })
  ).toBeDisabled()
  closeProject()
  completed.resolve(moved)
  expect(await within(dialog).findByRole('alert')).toBeVisible()
  expect(changeProjectLibrary).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)
})

it('rechecks ownership after a lost acknowledgement without moving or submitting twice', async () => {
  const {
    approve,
    dialog,
    jobs,
    writes,
    personal,
    moved,
    transferProjectToOrganization,
  } = await prepareProjectSubmission()
  transferProjectToOrganization.mockImplementationOnce(async () => {
    Object.assign(personal, moved)
    throw new Error('Response lost')
  })
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Could not confirm'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(jobs()).toHaveLength(1)
})

it('lets a user edit a rejected request after a move without losing the PDF or repeating the move', async () => {
  const { approve, createJob, jobs, transferProjectToOrganization } =
    await prepareProjectSubmission()
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Choose another quantity' }, { status: 400 })
  )
  await approve()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Choose another quantity'
  )
  clickButton('Edit part details')
  clickButton('Edit plate.kcl')
  fillField('Quantity', '2')
  clickButton('Update Part')
  clickButton('Return to Review')
  expect(verify).toHaveBeenCalledOnce()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(2)
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(await submittedParts(jobs().slice(1))).toMatchObject({
    parts: [
      {
        path: 'plate.kcl',
        quantity: 2,
        supporting_files: [
          { path: 'plate.pdf', project_version_id: 'reviewed-save' },
        ],
      },
      { path: 'pin.kcl' },
    ],
  })
})

it.each(['copy', 'move'])(
  'can retry a rejected quote after a successful %s without repeating it',
  async (operation) => {
    const local = operation === 'copy'
    const {
      approve,
      changeProjectLibrary,
      createJob,
      jobs,
      navigate,
      transferProjectToOrganization,
      writes,
    } = await prepareProjectSubmission({ local })
    createJob.mockResolvedValueOnce(
      Response.json({ message: 'Choose another material' }, { status: 400 })
    )
    await approve()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose another material'
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(jobs()).toHaveLength(1)
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    expect(await screen.findByText('Quote requested')).toBeVisible()
    expect(jobs()).toHaveLength(2)
    expect(writes()).toHaveLength(3)
    expect(navigate).toHaveBeenCalledTimes(local ? 1 : 0)
    expect(uploadProject).toHaveBeenCalledTimes(local ? 1 : 0)
    expect(transferProjectToOrganization).toHaveBeenCalledTimes(local ? 0 : 1)
    expect(changeProjectLibrary).toHaveBeenCalledTimes(local ? 0 : 1)
  }
)
