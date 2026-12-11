import { posix } from 'node:path'
import { JobTracker } from '@src/components/StatusBar/JobTracker'
import {
  StepConversionDialog,
  StepConversionSync,
  useStepConversionJobs,
} from '@src/components/StepConversions'
import type * as ConversionModule from '@src/lib/stepConversion'
import type { StepConversion } from '@src/lib/stepConversion'
import type * as ConversionResultModule from '@src/lib/stepConversionResult'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  jobs: [] as StepConversion[],
  listeners: new Set<() => void>(),
  configure: vi.fn().mockResolvedValue(undefined),
  enqueue: vi.fn().mockResolvedValue(undefined),
  retry: vi.fn().mockResolvedValue(undefined),
  retryWithZookeeper: vi.fn().mockResolvedValue(undefined),
  approveFallback: vi.fn().mockResolvedValue(undefined),
  verifyNative: vi.fn().mockResolvedValue(undefined),
  repairNative: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  cancel: vi.fn().mockResolvedValue(undefined),
  clear: vi.fn().mockResolvedValue(undefined),
  importToMain: vi.fn().mockResolvedValue(undefined),
  savePath: vi.fn().mockResolvedValue(undefined),
  openFile: vi.fn().mockResolvedValue(undefined),
  mkdir: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
  error: vi.fn(),
}))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    projectSession: {
      openFile: mocks.openFile,
      storageFor: () => ({
        batch: (
          _root: string,
          run: (
            operations: Partial<FileOperationsRegistryService>
          ) => Promise<unknown>
        ) => run({ createDirectory: mocks.mkdir, createFile: mocks.writeFile }),
      }),
    },
    auth: { useToken: () => 'token', useUser: () => ({ id: 'owner' }) },
  }),
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({ getModule: vi.fn() }))
vi.mock('react-hot-toast', () => ({ default: { error: mocks.error } }))
vi.mock('@src/lib/stepConversionResult', async (original) => ({
  ...(await original<typeof ConversionResultModule>()),
  importStepConversionToMain: mocks.importToMain,
}))
vi.mock('@src/lib/fs-zds', () => ({ default: posix }))
vi.mock('@src/lib/stepConversion', async (original) => ({
  ...(await original<typeof ConversionModule>()),
  stepConversions: {
    getSnapshot: () => mocks.jobs,
    subscribe: (listener: () => void) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
    configure: mocks.configure,
    enqueue: mocks.enqueue,
    retry: mocks.retry,
    retryWithZookeeper: mocks.retryWithZookeeper,
    approveFallback: mocks.approveFallback,
    verifyNative: mocks.verifyNative,
    repairNative: mocks.repairNative,
    remove: mocks.remove,
    cancel: mocks.cancel,
    clear: mocks.clear,
    savePath: mocks.savePath,
  },
}))
const source = new File(['ISO-10303-21;'], 'bracket.step')
const completed: StepConversion = {
  id: 'conversion',
  ownerId: 'owner',
  projectPath: '/original-project',
  source,
  status: 'completed',
  attempts: 1,
  files: { 'main.kcl': 'width = 10mm' },
  summary: 'The fillets remain approximate.',
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.jobs = []
})

describe('conversion confirmation', () => {
  test('shows credit and geometry notices before starting', async () => {
    const close = vi.fn()
    render(
      <StepConversionDialog
        source={source}
        projectPath="/project"
        onClose={close}
      />
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(
      screen.getByText(
        /sends this STEP file to Zookeeper and uses reasoning credits/i
      )
    ).toBeVisible()
    expect(
      screen.getByText(/Check the resulting geometry and parameter edits/)
    ).toBeVisible()
    expect(mocks.enqueue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Start conversion' }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(mocks.enqueue).toHaveBeenCalledWith('/project', source)
  })
  test('cancel does not start inference', () => {
    const close = vi.fn()
    render(
      <StepConversionDialog
        source={source}
        projectPath="/project"
        onClose={close}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(close).toHaveBeenCalledOnce()
    expect(mocks.enqueue).not.toHaveBeenCalled()
  })
  test('storage failure keeps the dialog open with a clear error', async () => {
    mocks.enqueue.mockRejectedValueOnce(new Error('Storage full'))
    const close = vi.fn()
    render(
      <StepConversionDialog
        source={source}
        projectPath="/project"
        onClose={close}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start conversion' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage full')
    expect(close).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: 'Start conversion' })
    ).toBeEnabled()
  })
})

function StepJobs() {
  return <JobTracker jobs={useStepConversionJobs()} />
}

function statusButton() {
  return screen.getByRole('button', { name: /^Jobs in progress/i })
}

function openStatusPanel() {
  fireEvent.click(statusButton())
  return screen.getByRole('dialog', { name: 'Jobs in progress' })
}

function expandStepJob(filename = source.name) {
  fireEvent.click(screen.getByRole('button', { name: filename }))
}

describe('background conversion status', () => {
  test('keeps the conversion service configured while the status bar comes and goes', () => {
    mocks.jobs = [completed]
    const view = render(<StepConversionSync />)
    expect(mocks.configure).toHaveBeenCalledWith('owner', 'token')
    view.rerender(
      <>
        <StepConversionSync />
        <StepJobs />
      </>
    )
    openStatusPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Hide jobs' }))
    view.rerender(<StepConversionSync />)
    expect(mocks.configure).toHaveBeenCalledTimes(1)
    view.unmount()
    expect(mocks.configure).toHaveBeenLastCalledWith('', '')
  })

  test('keeps details hidden while jobs update and reopens the latest status', () => {
    mocks.jobs = [
      { ...completed, id: 'first', status: 'running' },
      { ...completed, id: 'second', status: 'queued' },
    ]
    render(<StepJobs />)
    expect(statusButton()).toHaveAccessibleName(/2 active/i)
    expect(statusButton()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(source.name)).toBeNull()

    const panel = openStatusPanel()
    expect(statusButton()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(within(panel).getByRole('button', { name: 'Hide jobs' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    act(() => {
      mocks.jobs = [{ ...mocks.jobs[0], status: 'completed' }, mocks.jobs[1]]
      for (const notify of mocks.listeners) {
        notify()
      }
    })
    expect(statusButton()).toHaveAccessibleName(/1 active/i)
    expect(screen.queryByRole('dialog')).toBeNull()
    openStatusPanel()
    expandStepJob()
    expect(screen.getByRole('button', { name: 'Open KCL' })).toBeVisible()
  })

  test('shows a request for credit approval in the bar without opening details', () => {
    mocks.jobs = [{ ...completed, status: 'needs-credits' }]
    render(<StepJobs />)
    expect(statusButton()).toHaveAccessibleName(/1 to review/i)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.approveFallback).not.toHaveBeenCalled()
  })

  test('removes queued or waiting conversions and cancels the running conversion from its row', async () => {
    mocks.jobs = [
      { ...completed, id: 'queued', status: 'queued' },
      { ...completed, id: 'running', status: 'running' },
      { ...completed, id: 'approval', status: 'needs-credits' },
    ]
    render(<StepJobs />)
    const panel = within(openStatusPanel())
    const inProgress = within(panel.getByRole('list', { name: 'In progress' }))
    const waiting = within(panel.getByRole('list', { name: 'Needs attention' }))
    fireEvent.click(
      inProgress.getByRole('button', { name: 'Remove from queue' })
    )
    fireEvent.click(waiting.getByRole('button', { name: 'Remove from queue' }))
    fireEvent.click(inProgress.getByRole('button', { name: 'Cancel job' }))
    await waitFor(() => {
      expect(mocks.remove.mock.calls).toEqual([['queued'], ['approval']])
      expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('running')
    })
    expect(mocks.approveFallback).not.toHaveBeenCalled()
    expect(mocks.clear).not.toHaveBeenCalled()

    act(() => {
      mocks.jobs = [{ ...completed, id: 'running', status: 'canceling' }]
      for (const notify of mocks.listeners) {
        notify()
      }
    })
    expect(statusButton()).toHaveAccessibleName(/1 active/)
    expect(inProgress.getByText('Canceling…')).toBeVisible()
    expect(inProgress.queryByRole('button')).toBeNull()
    act(() => {
      mocks.jobs = [{ ...completed, id: 'running', status: 'canceled' }]
      for (const notify of mocks.listeners) {
        notify()
      }
    })
    expect(statusButton()).toHaveAccessibleName(/0 active/)
    expect(panel.queryByRole('list', { name: 'In progress' })).toBeNull()
    expect(panel.queryByRole('list', { name: 'Needs attention' })).toBeNull()
    const finished = within(panel.getByRole('list', { name: 'Finished' }))
    expect(finished.getByText('Canceled')).toBeVisible()
    expect(finished.queryByRole('button', { name: source.name })).toBeNull()
    expect(finished.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(
      finished.getByRole('button', { name: `Clear ${source.name}` })
    )
    await waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledExactlyOnceWith('running')
    )
  })

  test('explains an unconfirmed cancellation without offering result or retry actions', async () => {
    const error = 'Zookeeper did not confirm cancellation.'
    mocks.jobs = [{ ...completed, status: 'canceled', error }]
    render(<StepJobs />)
    const finished = within(
      within(openStatusPanel()).getByRole('list', { name: 'Finished' })
    )
    expect(finished.getByText('Cancellation unconfirmed')).toBeVisible()
    expect(finished.queryByText(error)).toBeNull()
    fireEvent.click(finished.getByRole('button', { name: source.name }))
    expect(finished.getByRole('alert')).toHaveTextContent(error)
    expect(
      finished.queryByRole('button', {
        name: /retry|import|open kcl|cancel job/i,
      })
    ).toBeNull()
    fireEvent.click(
      finished.getByRole('button', { name: `Clear ${source.name}` })
    )
    await waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(completed.id)
    )
  })

  test('lets a saved preview job retry with Zookeeper after confirming the credits', () => {
    mocks.jobs = [{ ...completed, backend: 'cascade', status: 'failed' }]
    render(<StepJobs />)
    openStatusPanel()
    expandStepJob()
    fireEvent.click(screen.getByRole('button', { name: 'Retry…' }))
    expect(screen.getByText(/reasoning credits/i)).toBeVisible()
    expect(mocks.retryWithZookeeper).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.retryWithZookeeper).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry conversion' }))
    expect(mocks.retryWithZookeeper).toHaveBeenCalledWith(completed.id)
    expect(mocks.retry).not.toHaveBeenCalled()
  })
  test('shows the engine failure in context when reopening a saved failed conversion', () => {
    vi.stubGlobal('electron', {
      stepCascade: { requiresNativeValidation: true },
    })
    try {
      const engine =
        'KCL execution failed: engine: command BooleanSubtract resulted in errors:'
      const folder = String.raw`C:\dev\scratch\step-cascade\attempt-1`
      mocks.jobs = [
        {
          ...completed,
          files: undefined,
          status: 'failed',
          allowFallback: true,
          error: `Error invoking remote method 'step-cascade.run': Error: STEP conversion returned no verified project (export_error). ${engine}. See ${folder}.`,
        },
      ]
      render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent(
        'A cut failed while building the generated KCL.'
      )
      expect(alert).not.toHaveTextContent(folder)
      expect(screen.queryByText(/Error invoking remote method/)).toBeNull()
      const details = screen.getByText('Technical details').closest('details')
      expect(details).not.toHaveAttribute('open')
      expect(details).toHaveTextContent(engine)
      expect(details).toHaveTextContent(folder)
      expect(screen.queryByRole('button', { name: 'Open KCL' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Retry…' }))
      expect(
        screen.getByText(/asked before Zookeeper uses reasoning credits/i)
      ).toBeVisible()
      expect(mocks.retry).not.toHaveBeenCalled()
      expect(mocks.approveFallback).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('explains fallback time and cost before authorizing the model', () => {
    vi.stubGlobal('electron', {
      stepCascade: { requiresNativeValidation: true },
    })
    try {
      const pending = { ...completed, status: 'needs-credits' as const }
      mocks.jobs = [pending]
      const view = render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      expect(
        screen.queryByText(
          /original STEP file|partial model|partially converted model/
        )
      ).toBeNull()
      mocks.jobs = [{ ...pending, fallbackInput: 'search_pending' }]
      view.rerender(<StepJobs />)
      expect(
        screen.getByText(/use a partial model if one is available/)
      ).toBeVisible()
      mocks.jobs = [{ ...pending, fallbackInput: 'kangaroo_partial' }]
      view.rerender(<StepJobs />)
      expect(
        screen.getByText(/start with the partially converted model/)
      ).toBeVisible()
      mocks.jobs = [{ ...pending, fallbackInput: 'blank' }]
      view.rerender(<StepJobs />)
      expect(
        screen.getByText(/build the model from the original STEP file/)
      ).toBeVisible()
      expect(screen.getByText(/can take several minutes/)).toHaveTextContent(
        'reasoning credits even if the conversion fails'
      )
      expect(mocks.approveFallback).not.toHaveBeenCalled()
      fireEvent.click(
        screen.getByRole('button', { name: /continue with zookeeper/i })
      )
      expect(screen.getByText(/Continuing includes one repair/)).toBeVisible()
      expect(mocks.approveFallback).toHaveBeenCalledWith(completed.id, true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('allows an eligible saved native failure to be repaired explicitly', () => {
    vi.stubGlobal('electron', {
      stepCascade: { requiresNativeValidation: true },
    })
    try {
      mocks.jobs = [
        {
          ...completed,
          status: 'failed',
          allowFallback: true,
          repairState: 'available',
        },
      ]
      render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      expect(
        screen.getByText(/one repair.*additional reasoning credits/i)
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole('button', { name: /repair with zookeeper/i })
      )
      expect(mocks.repairNative).toHaveBeenCalledWith(completed.id)
      expect(screen.queryByRole('button', { name: 'Open KCL' })).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('a source mesh that cannot be verified stops locally without offering another attempt', () => {
    vi.stubGlobal('electron', {
      stepCascade: { requiresNativeValidation: true },
    })
    try {
      mocks.jobs = [
        {
          ...completed,
          backend: 'cascade',
          status: 'failed',
          error:
            'STEP conversion returned no verified project (source_unverifiable). See C:\\scratch\\attempt-2.',
        },
      ]
      render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Conversion stopped before using Zookeeper credits.'
      )
      expect(screen.getByRole('alert')).toHaveTextContent(
        'You can still import the original STEP.'
      )
      expect(
        screen.queryByRole('button', {
          name: /retry|continue|repair|verify|open kcl/i,
        })
      ).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('an older paid result must pass native verification before opening', () => {
    vi.stubGlobal('electron', {
      stepCascade: { requiresNativeValidation: true },
    })
    try {
      mocks.jobs = [{ ...completed, allowFallback: true }]
      render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      expect(screen.queryByRole('button', { name: 'Open KCL' })).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Import to main.kcl' })
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: `Clear ${source.name}` })
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: /Remove from queue|Cancel job/ })
      ).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Verify in Zoo' }))
      expect(mocks.verifyNative).toHaveBeenCalledWith(completed.id)
      expect(mocks.retry).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('withholds Open KCL from an old native export until the desktop interpreter checks it', () => {
    vi.stubGlobal('electron', {
      stepCascade: {
        requiresNativeValidation: true,
        requiresDesktopValidation: true,
      },
    })
    try {
      mocks.jobs = [{ ...completed, allowFallback: true, nativeVerified: true }]
      const view = render(<StepJobs />)
      openStatusPanel()
      expandStepJob()
      expect(screen.queryByRole('button', { name: 'Open KCL' })).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Import to main.kcl' })
      ).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Verify in Zoo' })
      ).toBeVisible()
      mocks.jobs = [{ ...mocks.jobs[0], desktopVerified: true }]
      view.rerender(<StepJobs />)
      const finished = within(screen.getByRole('list', { name: 'Finished' }))
      fireEvent.click(finished.getByRole('button', { name: source.name }))
      expect(screen.getByRole('button', { name: 'Open KCL' })).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Import to main.kcl' })
      ).toBeEnabled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('shows background status for each STEP file and confirms credits before retrying', async () => {
    mocks.jobs = ['queued', 'running', 'completed', 'failed'].map((status) => ({
      ...completed,
      id: status,
      source: new File(['STEP'], `${status}.step`),
      status: status as StepConversion['status'],
      error: status === 'failed' ? 'Connection lost' : undefined,
    }))
    render(<StepJobs />)
    const panel = openStatusPanel()
    for (const job of mocks.jobs) {
      expect(within(panel).getByText(job.source.name)).toBeVisible()
    }
    expect(screen.queryByRole('alert')).toBeNull()
    expandStepJob('completed.step')
    expect(
      screen.getByText('The fillets remain approximate.')
    ).toBeInTheDocument()
    expandStepJob('failed.step')
    expect(screen.getByRole('alert')).toHaveTextContent('Connection lost')
    fireEvent.click(screen.getByRole('button', { name: 'Retry…' }))
    expect(
      screen.getByText(
        /sends the saved STEP file to Zookeeper and uses reasoning credits/i
      )
    ).toBeVisible()
    expect(mocks.retry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry conversion' }))
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith('failed'))
  })
  test('opens results in a new folder in the originally selected project', async () => {
    mocks.jobs = [completed]
    render(<StepJobs />)
    openStatusPanel()
    expandStepJob()
    fireEvent.click(screen.getByRole('button', { name: 'Open KCL' }))
    await waitFor(() => expect(mocks.openFile).toHaveBeenCalledOnce())
    const path = mocks.savePath.mock.calls[0][1] as string
    expect(path).toMatch(/^\/original-project\/converted-[^/]+\/main.kcl$/)
    expect(mocks.writeFile).toHaveBeenCalledWith(path, 'width = 10mm')
    expect(mocks.openFile).toHaveBeenCalledWith(path, {
      projectPath: completed.projectPath,
    })
  })
  test('opening a saved result again preserves user edits', async () => {
    mocks.jobs = [
      { ...completed, savedPath: '/original-project/converted/result.kcl' },
    ]
    render(<StepJobs />)
    openStatusPanel()
    expandStepJob()
    fireEvent.click(screen.getByRole('button', { name: 'Open KCL' }))
    await waitFor(() => expect(mocks.openFile).toHaveBeenCalledOnce())
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })
  test('keeps the only copy of a generated result until clearing is confirmed', async () => {
    mocks.jobs = [completed]
    render(<StepJobs />)
    const panel = within(openStatusPanel())
    const clearJob = () =>
      panel.getByRole('button', { name: `Clear ${source.name}` })
    fireEvent.click(clearJob())
    expect(panel.getByRole('button', { name: 'Clear job' })).toBeVisible()
    expect(mocks.clear).not.toHaveBeenCalled()
    fireEvent.click(panel.getByRole('button', { name: 'Keep job' }))
    expect(panel.queryByRole('button', { name: 'Clear job' })).toBeNull()
    expect(panel.getByRole('button', { name: source.name })).toBeVisible()
    expect(mocks.clear).not.toHaveBeenCalled()
    fireEvent.click(clearJob())
    fireEvent.click(panel.getByRole('button', { name: 'Clear job' }))
    await waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(completed.id)
    )
  })
  test('clears a failed conversion from the collapsed row without confirmation', async () => {
    mocks.jobs = [{ ...completed, status: 'failed', files: undefined }]
    render(<StepJobs />)
    const panel = within(openStatusPanel())
    fireEvent.click(panel.getByRole('button', { name: `Clear ${source.name}` }))
    await waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(completed.id)
    )
    expect(panel.queryByRole('button', { name: 'Clear job' })).toBeNull()
    expect(panel.queryByRole('button', { name: 'Retry…' })).toBeNull()
  })
  test('uses the selected conversion for Open KCL, import to main, and clear when two projects have the same filename', async () => {
    const first = {
      ...completed,
      id: 'first',
      projectPath: '/one',
      savedPath: '/one/converted-first/main.kcl',
    }
    const second = {
      ...completed,
      id: 'second',
      projectPath: '/two',
      savedPath: '/two/converted-second/main.kcl',
    }
    mocks.jobs = [first, second]
    render(<StepJobs />)
    const panel = within(openStatusPanel())
    const rows = panel.getAllByRole('listitem')
    const firstRow = within(rows[0])
    const secondRow = within(rows[1])
    expect(
      panel.queryByRole('button', { name: 'Import to main.kcl' })
    ).toBeNull()
    fireEvent.click(firstRow.getByRole('button', { name: source.name }))
    fireEvent.click(firstRow.getByRole('button', { name: 'Open KCL' }))
    await waitFor(() =>
      expect(mocks.openFile).toHaveBeenCalledExactlyOnceWith(first.savedPath, {
        projectPath: first.projectPath,
      })
    )
    expect(mocks.importToMain).not.toHaveBeenCalled()
    fireEvent.click(secondRow.getByRole('button', { name: source.name }))
    fireEvent.click(
      secondRow.getByRole('button', { name: 'Import to main.kcl' })
    )
    await waitFor(() =>
      expect(mocks.importToMain).toHaveBeenCalledExactlyOnceWith(
        second,
        expect.objectContaining({ openFile: mocks.openFile })
      )
    )
    expect(mocks.openFile).toHaveBeenCalledOnce()
    expect(mocks.clear).not.toHaveBeenCalled()
    fireEvent.click(
      firstRow.getByRole('button', { name: `Clear ${source.name}` })
    )
    await waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledExactlyOnceWith(first.id)
    )
    expect(mocks.importToMain).toHaveBeenCalledOnce()
  })
  test('disk write failure retains the result and lets the user try opening again', async () => {
    mocks.jobs = [completed]
    mocks.writeFile.mockRejectedValueOnce(new Error('disk full'))
    render(<StepJobs />)
    openStatusPanel()
    expandStepJob()
    fireEvent.click(screen.getByRole('button', { name: 'Open KCL' }))
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        expect.stringContaining('conversion is retained')
      )
    )
    expect(mocks.openFile).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open KCL' })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open KCL' }))
    await waitFor(() => expect(mocks.openFile).toHaveBeenCalledOnce())
    expect(mocks.mkdir.mock.calls[0][0]).not.toEqual(
      mocks.mkdir.mock.calls[1][0]
    )
  })
  test('shows the reason an import failed and lets the user retry', async () => {
    mocks.jobs = [completed]
    mocks.importToMain.mockRejectedValueOnce(
      new Error('The project is read-only.')
    )
    render(<StepJobs />)
    openStatusPanel()
    expandStepJob()
    const importButton = () =>
      screen.getByRole('button', { name: 'Import to main.kcl' })
    fireEvent.click(importButton())
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        expect.stringContaining('The project is read-only.')
      )
    )
    fireEvent.click(importButton())
    await waitFor(() => expect(mocks.importToMain).toHaveBeenCalledTimes(2))
    expect(mocks.clear).not.toHaveBeenCalled()
  })
})
