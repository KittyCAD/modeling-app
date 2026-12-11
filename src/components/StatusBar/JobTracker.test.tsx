import {
  JobTracker,
  type TrackedJob,
} from '@src/components/StatusBar/JobTracker'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import toast from 'react-hot-toast'
import { describe, expect, test, vi } from 'vitest'

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }))

function jobsButton() {
  return screen.getByRole('button', { name: /^Jobs in progress/i })
}

function openJobs() {
  fireEvent.click(jobsButton())
  return screen.getByRole('dialog', { name: 'Jobs in progress' })
}

describe('Jobs in progress', () => {
  test('only shows the control when there is work or history', () => {
    const view = render(<JobTracker jobs={[]} />)
    expect(screen.queryByRole('button')).toBeNull()
    view.rerender(
      <JobTracker
        jobs={[
          {
            id: 'finished',
            kind: 'Export',
            title: 'Housing',
            status: 'completed',
          },
        ]}
      />
    )
    expect(jobsButton()).toHaveAccessibleName(/0 active/i)
    expect(jobsButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Housing')).toBeNull()
    expect(
      within(openJobs()).getByRole('heading', { name: 'Finished' })
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'In progress' })).toBeNull()
    expect(
      screen.queryByRole('heading', { name: 'Needs attention' })
    ).toBeNull()
    view.rerender(<JobTracker jobs={[]} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('groups jobs from different sources and counts queued and running work', () => {
    render(
      <JobTracker
        jobs={[
          {
            id: 'export',
            kind: 'Export',
            title: 'Extruder',
            status: 'running',
            statusLabel: 'Rendering mesh',
          },
          {
            id: 'conversion',
            kind: 'Conversion',
            title: 'Shaft',
            status: 'queued',
          },
          {
            id: 'approval',
            kind: 'Conversion',
            title: 'Pump',
            status: 'needs-attention',
          },
          { id: 'archive', kind: 'Export', title: 'Case', status: 'completed' },
        ]}
      />
    )
    expect(jobsButton()).toHaveAccessibleName(/2 active/i)
    const panel = within(openJobs())
    for (const title of ['In progress', 'Needs attention', 'Finished']) {
      expect(panel.getByRole('heading', { name: title })).toBeVisible()
    }
    const active = within(panel.getByRole('list', { name: 'In progress' }))
    expect(active.getByText('Extruder')).toBeVisible()
    expect(active.getByText('Shaft')).toBeVisible()
    expect(active.getByText('Rendering mesh')).toBeVisible()
    expect(
      panel.getByRole('list', { name: 'Needs attention' })
    ).toHaveTextContent('Pump')
    expect(panel.getByRole('list', { name: 'Finished' })).toHaveTextContent(
      'Case'
    )
    expect(
      panel.queryByRole('button', { name: /Cancel job|Remove from queue/ })
    ).toBeNull()
  })

  test('keeps actions attached to their job when titles match and the rows reorder', () => {
    const openExport = vi.fn()
    const openConversion = vi.fn()
    const exportJob = {
      id: 'export',
      kind: 'Export',
      title: 'Case',
      status: 'completed' as const,
      details: (
        <button type="button" onClick={openExport}>
          Download file
        </button>
      ),
    }
    const conversionJob = {
      id: 'conversion',
      kind: 'Conversion',
      title: 'Case',
      status: 'completed' as const,
      details: (
        <button type="button" onClick={openConversion}>
          Open model
        </button>
      ),
    }
    const view = render(<JobTracker jobs={[exportJob, conversionJob]} />)
    const panel = within(openJobs())
    const rows = () => panel.getAllByRole('button', { name: 'Case' })
    expect(rows()).toHaveLength(2)
    expect(panel.queryByRole('button', { name: 'Download file' })).toBeNull()
    expect(panel.queryByRole('button', { name: 'Open model' })).toBeNull()
    fireEvent.click(rows()[0])
    view.rerender(<JobTracker jobs={[conversionJob, exportJob]} />)
    expect(rows()[1]).toHaveAttribute('aria-expanded', 'true')
    expect(rows()[0]).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(panel.getByRole('button', { name: 'Download file' }))
    expect(openExport).toHaveBeenCalledOnce()
    expect(openConversion).not.toHaveBeenCalled()
    fireEvent.click(rows()[0])
    fireEvent.click(panel.getByRole('button', { name: 'Open model' }))
    expect(openConversion).toHaveBeenCalledOnce()
    expect(openExport).toHaveBeenCalledOnce()
    fireEvent.click(panel.getByRole('button', { name: 'Hide jobs' }))
    openJobs()
    expect(screen.queryByRole('button', { name: 'Download file' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open model' })).toBeNull()
  })

  test('returns focus on Escape and dismisses when another control is clicked', async () => {
    render(
      <>
        <JobTracker
          jobs={[
            { id: 'export', kind: 'Export', title: 'Plate', status: 'queued' },
          ]}
        />
        <button type="button">Project menu</button>
      </>
    )
    const hide = within(openJobs()).getByRole('button', { name: 'Hide jobs' })
    hide.focus()
    fireEvent.keyDown(hide, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(jobsButton()).toHaveFocus()
    openJobs()
    const outside = screen.getByRole('button', { name: 'Project menu' })
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    fireEvent.pointerDown(outside)
    fireEvent.mouseDown(outside)
    fireEvent.click(outside)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('clears only the selected finished job without expanding its details', async () => {
    const clear = vi.fn().mockResolvedValue(undefined)
    const states = [
      'queued',
      'running',
      'canceling',
      'needs-attention',
      'completed',
      'failed',
      'canceled',
    ] as const
    const jobs: TrackedJob[] = states.map((status) => ({
      id: status,
      kind: 'Export',
      title: status,
      status,
      details: <span>Export details for {status}</span>,
      onClear: () => clear(status),
    }))
    jobs.push({
      id: 'readonly',
      kind: 'Export',
      title: 'Read-only',
      status: 'completed',
    })
    const view = render(<JobTracker jobs={jobs} />)
    const panel = within(openJobs())
    expect(panel.getAllByRole('button', { name: /^Clear / })).toHaveLength(3)
    expect(panel.getByRole('button', { name: 'Clear completed' })).toBeVisible()
    fireEvent.click(panel.getByRole('button', { name: 'Clear failed' }))
    await waitFor(() => expect(clear).toHaveBeenCalledExactlyOnceWith('failed'))
    expect(panel.queryByText(/Export details/)).toBeNull()

    view.rerender(
      <JobTracker jobs={jobs.filter((job) => job.id !== 'failed')} />
    )
    expect(panel.queryByRole('button', { name: 'Clear failed' })).toBeNull()
    expect(panel.getByRole('button', { name: 'Clear completed' })).toBeEnabled()
    expect(jobsButton()).toHaveAccessibleName(/3 active/)
  })

  test.each([
    {
      status: 'queued',
      callback: 'onRemove',
      label: 'Remove from queue',
      pendingLabel: 'Removing…',
      error: 'Could not remove the job from the queue. Try again.',
    },
    {
      status: 'running',
      callback: 'onCancel',
      label: 'Cancel job',
      pendingLabel: 'Canceling…',
      error: 'Could not cancel the job. Try again.',
    },
  ] as const)(
    'offers "$label" directly and lets the user retry on failure',
    async ({ status, callback, label, pendingLabel, error }) => {
      const pending = Promise.withResolvers<undefined>()
      const run = vi
        .fn()
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue(undefined)
      const job: TrackedJob = {
        id: 'export:one',
        kind: 'Export',
        title: 'Case',
        status,
        details: <span>Export settings</span>,
        [callback]: run,
      }
      render(<JobTracker jobs={[job]} />)
      const panel = within(openJobs())
      const button = panel.getByRole('button', {
        name: label,
        description: job.title,
      })
      expect(button).toBeVisible()
      expect(panel.queryByText('Export settings')).toBeNull()
      fireEvent.click(button)
      expect(button).toBeDisabled()
      expect(button).toHaveTextContent(pendingLabel)
      fireEvent.click(button)
      expect(run).toHaveBeenCalledOnce()
      pending.reject(new Error('Storage unavailable'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(error))
      expect(button).toBeEnabled()
      fireEvent.click(button)
      await waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    }
  )

  test('keeps a job available after clearing fails', async () => {
    const clear = vi
      .fn()
      .mockRejectedValueOnce(new Error('Storage unavailable'))
      .mockResolvedValue(undefined)
    render(
      <JobTracker
        jobs={[
          {
            id: 'export',
            kind: 'Export',
            title: 'Housing',
            status: 'completed',
            onClear: clear,
          },
        ]}
      />
    )
    const panel = within(openJobs())
    fireEvent.click(panel.getByRole('button', { name: 'Clear Housing' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    fireEvent.click(panel.getByRole('button', { name: 'Clear Housing' }))
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(2))
  })
})
