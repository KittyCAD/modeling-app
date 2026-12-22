import {
  checkBodies,
  collectFiles,
  uploadProject,
  registry,
  clickButton,
  submittedParts,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { prepareProjectSubmission } from '@src/lib/manufacturing/FactoryAreaSubmissionFixture'
import type { App } from '@src/lib/app'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { getProjectArchiveEntrypointPath } from '@src/lib/cloudProjects/runtime/archive'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { JobFormView } from '@src/lib/manufacturing/FactoryArea'

it('validates and copies the files saved when a local quote is confirmed', async () => {
  const savedAfterReview = {
    'plate.kcl': 'import "shape.kcl" as shape',
    'shape.kcl': 'edge = 9',
    'plate.pdf': 'updated drawing',
  }
  const updatedFiles = Object.entries(savedAfterReview).map(
    ([relativePath, contents]) => ({
      relativePath,
      data: new TextEncoder().encode(contents),
    })
  )
  const {
    account,
    approve,
    createJob,
    dialog,
    draft,
    copyRevision,
    tabs,
    navigate,
    writes,
    jobs,
  } = await prepareProjectSubmission({ local: true, savedAfterReview })
  expect(checkBodies).toHaveBeenCalledTimes(1)
  const [, , parts, , archive] = checkBodies.mock.calls[0]
  expect(await parts[0].files[0].data.text()).toBe(
    savedAfterReview['plate.kcl']
  )
  expect(archive).toEqual(expect.arrayContaining(updatedFiles))
  expect(uploadProject).not.toHaveBeenCalled()
  expect(dialog).toHaveTextContent(
    /saved version in a cloud library owned by Prototype Workshop/
  )
  expect(dialog).toHaveTextContent(/All 5 project files will be copied/)
  expect(dialog).toHaveTextContent(/local files will stay on this computer/i)
  expect(dialog).toHaveTextContent(
    /edit the cloud project and submit a revision/i
  )
  expect(dialog).toHaveTextContent(/requesting a quote, not placing an order/)
  expect(
    within(dialog).getByRole('combobox', { name: 'Organization library' })
  ).toHaveDisplayValue('Shared Projects')
  clickButton('Close', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()
  expect(account.draft.peek()).toBe(draft)
  expect(uploadProject).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
  const response = Promise.withResolvers<Response>()
  createJob.mockImplementationOnce(() => response.promise)
  await approve()
  await waitFor(() => expect(jobs()).toHaveLength(1))
  expect(navigate).not.toHaveBeenCalled()
  response.resolve(
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      '/project/copy?workspace=manufacture&scope=project',
      { state: { workspaceTabId: tabs.activeId.peek(), replaceProject: true } }
    )
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledTimes(1)
  expect(uploadProject.mock.calls[0][2]).toEqual(
    expect.arrayContaining([
      ...updatedFiles,
      expect.objectContaining({ relativePath: 'pin.kcl' }),
      expect.objectContaining({ relativePath: 'unselected.txt' }),
    ])
  )
  expect(uploadProject.mock.calls[0][3]).toEqual({ libraryId: 'shared' })
  expect(await submittedParts(jobs())).toMatchObject({
    project_id: 'copy',
    parts: [
      {
        path: 'plate.kcl',
        project_version_id: copyRevision,
        supporting_files: [
          { path: 'plate.pdf', project_version_id: copyRevision },
        ],
      },
      { path: 'pin.kcl', project_version_id: copyRevision },
    ],
  })
})

it('opens the selected STEP in a cloud copy that has no default or KCL file', async () => {
  const entry = 'parts/shaft.STP'
  const { approve, jobs, copyRevision } = await prepareProjectSubmission({
    local: true,
    entries: [entry],
  })
  await approve()
  await screen.findByText('Quote requested')
  const archive = uploadProject.mock.calls[0][2]
  expect(getProjectArchiveEntrypointPath(archive)).toBe(entry)
  expect(await submittedParts(jobs())).toMatchObject({
    project_id: 'copy',
    parts: [{ path: entry, project_version_id: copyRevision }],
  })
})

it('requires checking Zoo Cloud after a lost copy acknowledgement', async () => {
  const { approve, account, jobs } = await prepareProjectSubmission({
    local: true,
  })
  uploadProject.mockRejectedValueOnce(new Error('Response lost'))
  await approve()
  expect(await screen.findByText('Check your Zoo Cloud library')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'I found the copy. Discard submission' })
  ).toBeVisible()
  clickButton('I checked and no copy appeared')
  expect(account.draft.peek().parts).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledTimes(1)
  expect(jobs()).toHaveLength(0)
})

it('keeps edits in the local tab when the model changes while the job is being submitted', async () => {
  const { approve, createJob, jobs, navigate } = await prepareProjectSubmission(
    { local: true }
  )
  const editor = requireSuccess(
    registry
      .required(editorsService)
      .openEditor('/Assembly/plate.kcl', 'original')
  )
  const response = Promise.withResolvers<Response>()
  createJob.mockImplementationOnce(() => response.promise)
  await approve()
  await waitFor(() => expect(jobs()).toHaveLength(1))
  editor.dispatch({ changes: { from: 0, to: 8, insert: 'edited' } })
  response.resolve(
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(editor.contents.peek()).toBe('edited')
  expect(navigate).not.toHaveBeenCalled()
  expect(uploadProject).toHaveBeenCalledTimes(1)
})

it('requires fresh consent if a saved file changes before saving a local project', async () => {
  const { approve, dialog, personal, writes } = await prepareProjectSubmission({
    local: true,
  })
  collectFiles.mockResolvedValueOnce(
    personal.files.map(({ relative_path }) => ({
      relativePath: relative_path,
      data: new TextEncoder().encode(
        relative_path === 'unselected.txt' ? 'changed' : relative_path
      ),
    }))
  )
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Saved files changed'
  )
  expect(uploadProject).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
})

it('resumes an acknowledged cloud copy in a fresh Area after the local source closes', async () => {
  const { account, approve, createJob, jobs, closeProject, navigate } =
    await prepareProjectSubmission({ local: true })
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Review quantity' }, { status: 422 })
  )
  await approve()
  await screen.findByRole('alert')
  cleanup()
  closeProject()
  render(
    <MemoryRouter>
      <JobFormView />
    </MemoryRouter>
  )
  clickButton('Confirm and submit')
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledOnce()
  expect(account.draft.peek().receipt?.id).toBe('job-5')
  expect(navigate).not.toHaveBeenCalled()
})

it('prepares, saves and retries a quote with no mounted Manufacturing Areas', async () => {
  const { account, draft, createJob, jobs, writes, copyRevision } =
    await prepareProjectSubmission({ local: true, browseElsewhere: true })
  cleanup()
  const app = { registry } as App
  checkBodies.mockClear()
  const submission = account.submission(app, draft)
  const quote = await submission.confirm()
  if (!quote || quote instanceof Error || !('choice' in quote))
    throw new Error('Expected consent for local copy')
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Retry quote' }, { status: 422 })
  )
  expect(await submission.approve(quote, 'shared')).toBeInstanceOf(Error)
  const rejected = account.draft.peek()
  expect(rejected.opening).toBeUndefined()
  expect(rejected.order?.parts[0].project.id).toBe('copy')
  expect(rejected.order?.delivery?.revision_id).toBe('address-revision')
  const resumed = render(<JobFormView />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry quote')
  resumed.unmount()
  await submission.approve(quote, 'shared')
  expect(jobs()).toHaveLength(1)
  await account.submission(app, rejected).confirm()
  expect(checkBodies).toHaveBeenCalledTimes(2)
  expect(account.draft.peek().receipt?.id).toBe('job-5')
  expect(jobs()).toHaveLength(2)
  expect(await submittedParts(jobs().slice(1))).toMatchObject({
    project_id: 'copy',
    parts: [
      { project_version_id: copyRevision },
      { project_version_id: copyRevision },
    ],
  })
  expect(writes()).toHaveLength(3)
  expect(uploadProject).toHaveBeenCalledOnce()
})

it('copies the retained quote source without replacing an unrelated tab', async () => {
  const { approve, navigate, jobs } = await prepareProjectSubmission({
    local: true,
    browseElsewhere: true,
  })
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(1)
  expect(uploadProject).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  navigate.mockRejectedValueOnce(new Error('Offline'))
  clickButton('Submit another job')
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not open')
  expect(screen.getByText('Quote requested')).toBeVisible()
  navigate.mockClear()
  clickButton('Submit another job')
  const href = '/project/copy?workspace=manufacture&scope=project'
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledExactlyOnceWith(href, {
      state: {
        workspaceTabId: expect.stringMatching(/^file-tab:/),
        revealArea: expect.objectContaining({ href, areaId: 'manufacturing' }),
      },
    })
  )
  expect(jobs()).toHaveLength(1)
  expect(uploadProject).toHaveBeenCalledOnce()
})
