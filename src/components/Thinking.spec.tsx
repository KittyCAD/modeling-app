import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import toast from 'react-hot-toast'

import type { MlCopilotFile, MlCopilotServerMessage } from '@kittycad/lib'
import {
  ExportDownloadFiles,
  FilesSnapshot,
  Thinking,
} from '@src/components/Thinking'
import type { ZookeeperActivity } from '@src/lib/zookeeper/activityMessages'

// Mock a small valid PNG image (1x1 transparent pixel)
const MOCK_PNG_DATA = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]

// Mock a small valid JPEG image header
const MOCK_JPEG_DATA = [
  255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255,
  219, 0, 67, 0, 8, 6, 6, 7, 6, 5, 8, 7, 7, 7, 9, 9, 8, 10, 12, 20, 13, 12, 11,
  11, 12, 25, 18, 19, 15, 20, 29, 26, 31, 30, 29, 26, 28, 28, 32, 36, 46, 39,
  32, 34, 44, 35, 28, 28, 40, 55, 41, 44, 48, 49, 52, 52, 52, 31, 39, 57, 61,
  56, 50, 60, 46, 51, 52, 50, 255, 217,
]

// Mock PDF data (just the header for testing purposes)
const MOCK_PDF_DATA = [
  37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 226, 227, 207, 211, 10,
]

describe('FilesSnapshot', () => {
  let createObjectURLMock: ReturnType<typeof vi.fn>
  let revokeObjectURLMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    let nextUrl = 0
    createObjectURLMock = vi.fn(
      (blob: Blob) => `blob:mock-url-${blob.type}-${++nextUrl}`
    )
    revokeObjectURLMock = vi.fn()

    global.URL.createObjectURL =
      createObjectURLMock as typeof URL.createObjectURL
    global.URL.revokeObjectURL =
      revokeObjectURLMock as typeof URL.revokeObjectURL
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('renders an unavailable replay attachment without offering a download', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'missing.png',
        mimetype: 'image/png',
        data: [],
        metadata: {
          zoo_replay_error: 'attachment_unavailable',
        },
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(screen.getByText('Zookeeper File')).toBeInTheDocument()
    expect(screen.getByText('missing.png')).toBeInTheDocument()
    expect(screen.getByText('Attachment unavailable')).toBeInTheDocument()

    expect(
      screen.getByLabelText('missing.png: Attachment unavailable')
    ).toBeInTheDocument()

    expect(
      screen.queryByTitle('Click to download missing.png')
    ).not.toBeInTheDocument()

    expect(createObjectURLMock).not.toHaveBeenCalled()
  })

  test('fetches a metadata-only attachment before rendering its contents', () => {
    const attachmentRef = {
      prompt_id: '00000000-0000-4000-8000-000000000001',
      seq: 3,
      index: 1,
      content_hash:
        'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    }
    const attachmentKey = `${attachmentRef.prompt_id}:${attachmentRef.seq}:${attachmentRef.index}`
    const files: MlCopilotFile[] = [
      {
        name: 'reference.png',
        mimetype: 'image/png',
        data: [],
        attachment_ref: attachmentRef,
      },
    ]
    const onFetchAttachment = vi.fn()
    const { rerender } = render(
      <FilesSnapshot files={files} onFetchAttachment={onFetchAttachment} />
    )

    expect(createObjectURLMock).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'reference.png: Load attachment',
      })
    )
    expect(onFetchAttachment).toHaveBeenCalledOnce()
    expect(onFetchAttachment).toHaveBeenCalledWith(attachmentRef)

    rerender(
      <FilesSnapshot
        files={files}
        attachmentFetches={{
          [attachmentKey]: { status: 'loading' },
        }}
        onFetchAttachment={onFetchAttachment}
      />
    )
    expect(
      screen.getByRole('button', {
        name: 'reference.png: Loading attachment',
      })
    ).toBeDisabled()

    rerender(
      <FilesSnapshot
        files={files}
        attachmentFetches={{
          [attachmentKey]: {
            status: 'loaded',
            file: { ...files[0], data: MOCK_PNG_DATA },
          },
        }}
        onFetchAttachment={onFetchAttachment}
      />
    )

    expect(screen.getByAltText('reference.png')).toBeInTheDocument()
    expect(createObjectURLMock).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'reference.png' }))
    expect(
      screen.getByRole('dialog', { name: 'Image preview' })
    ).toBeInTheDocument()
    expect(onFetchAttachment).toHaveBeenCalledOnce()
  })

  test('preserves image URLs when the reasoning parent rerenders', () => {
    const file: MlCopilotFile = {
      name: 'snapshot.png',
      mimetype: 'image/png',
      data: MOCK_PNG_DATA,
    }
    const view = () => (
      <Thinking
        thoughts={[{ files: { files: [{ ...file, data: [...file.data] }] } }]}
        isDone={true}
        onlyShowImmediateThought={false}
      />
    )
    const { rerender } = render(view())
    const image = screen.getByAltText(file.name)
    const url = image.getAttribute('src')

    rerender(view())
    rerender(view())

    expect(screen.getByAltText(file.name)).toBe(image)
    expect(image).toHaveAttribute('src', url)
    expect(createObjectURLMock).toHaveBeenCalledOnce()
    expect(revokeObjectURLMock).not.toHaveBeenCalled()
  })

  test('downloads a saved inline attachment without serializing its bytes', () => {
    const data = Object.assign([...MOCK_PDF_DATA], {
      toJSON() {
        throw new RangeError('Invalid string length')
      },
    })
    const file = { name: 'drawing.pdf', mimetype: 'application/pdf', data }
    const download = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    render(<FilesSnapshot files={[file]} />)
    fireEvent.click(screen.getByTitle('Click to download drawing.pdf'))

    expect(download.mock.instances[0]).toHaveAttribute('download', file.name)
    expect(download.mock.instances[0]).toHaveAttribute(
      'href',
      createObjectURLMock.mock.results[0].value
    )
  })

  test('keeps the first preview usable when a second attachment loads', () => {
    const firstRef = {
      prompt_id: 'prompt',
      seq: 1,
      index: 0,
      content_hash: 'sha256:' + '0'.repeat(64),
    }
    const secondRef = { prompt_id: 'prompt', seq: 1, index: 1 }
    const first: MlCopilotFile = {
      name: 'first.png',
      mimetype: 'image/png',
      data: [],
      attachment_ref: firstRef,
    }
    const second = { ...first, name: 'second.png', attachment_ref: secondRef }
    const loadedFirst = { ...first, data: MOCK_PNG_DATA }
    const loadedSecond = { ...second, data: MOCK_PNG_DATA }
    const onFetchAttachment = vi.fn()
    const { rerender, unmount } = render(
      <FilesSnapshot
        files={[first, second]}
        attachmentFetches={{
          'prompt:1:0': { status: 'loaded', file: loadedFirst },
        }}
        onFetchAttachment={onFetchAttachment}
      />
    )
    const firstUrl = screen.getByAltText(first.name).getAttribute('src')

    fireEvent.click(screen.getByRole('button', { name: /second.png: Load/ }))
    expect(onFetchAttachment).toHaveBeenCalledExactlyOnceWith(secondRef)
    rerender(
      <FilesSnapshot
        files={[first, second]}
        attachmentFetches={{
          'prompt:1:0': { status: 'loaded', file: loadedFirst },
          'prompt:1:1': { status: 'loading' },
        }}
        onFetchAttachment={onFetchAttachment}
      />
    )
    expect(screen.getByAltText(first.name)).toHaveAttribute('src', firstUrl)
    expect(createObjectURLMock).toHaveBeenCalledOnce()
    expect(revokeObjectURLMock).not.toHaveBeenCalled()

    rerender(
      <FilesSnapshot
        files={[first, second]}
        attachmentFetches={{
          'prompt:1:0': { status: 'loaded', file: loadedFirst },
          'prompt:1:1': { status: 'loaded', file: loadedSecond },
        }}
        onFetchAttachment={onFetchAttachment}
      />
    )
    expect(screen.getByAltText(first.name)).toHaveAttribute('src', firstUrl)
    const secondUrl = screen.getByAltText(second.name).getAttribute('src')
    expect(createObjectURLMock).toHaveBeenCalledTimes(2)
    expect(revokeObjectURLMock).not.toHaveBeenCalled()
    unmount()
    expect(revokeObjectURLMock).toHaveBeenCalledTimes(2)
    expect(revokeObjectURLMock).toHaveBeenCalledWith(firstUrl)
    expect(revokeObjectURLMock).toHaveBeenCalledWith(secondUrl)
  })

  test.each([
    { label: 'inline bytes', data: [3, 2, 1], mimetype: 'image/png' },
    { label: 'MIME type', data: [1, 2, 3], mimetype: 'image/jpeg' },
  ])('updates the URL when $label changes', ({ data, mimetype }) => {
    const file: MlCopilotFile = {
      name: 'snapshot.png',
      mimetype: 'image/png',
      data: [1, 2, 3],
    }
    const { rerender } = render(<FilesSnapshot files={[file]} />)
    const oldUrl = screen.getByAltText(file.name).getAttribute('src')

    rerender(<FilesSnapshot files={[{ ...file, data, mimetype }]} />)

    expect(screen.getByAltText(file.name)).not.toHaveAttribute('src', oldUrl)
    expect(createObjectURLMock).toHaveBeenCalledTimes(2)
    expect(revokeObjectURLMock).toHaveBeenCalledExactlyOnceWith(oldUrl)
  })

  test('renders a single image file with correct filename', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'test-image.png',
        mimetype: 'image/png',
        data: MOCK_PNG_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(screen.getByText('Zookeeper File')).toBeInTheDocument()
    expect(screen.getByText('test-image.png')).toBeInTheDocument()
    expect(screen.getByAltText('test-image.png')).toBeInTheDocument()
  })

  test('renders multiple image files with count in header', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'image1.png',
        mimetype: 'image/png',
        data: MOCK_PNG_DATA,
      },
      {
        name: 'image2.jpeg',
        mimetype: 'image/jpeg',
        data: MOCK_JPEG_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(screen.getByText('Zookeeper Files (2)')).toBeInTheDocument()
    expect(screen.getByText('image1.png')).toBeInTheDocument()
    expect(screen.getByText('image2.jpeg')).toBeInTheDocument()
  })

  test('renders non-image files with file icon', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'document.pdf',
        mimetype: 'application/pdf',
        data: MOCK_PDF_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(screen.getByText('Zookeeper File')).toBeInTheDocument()
    expect(screen.getByText('document.pdf')).toBeInTheDocument()
  })

  test('renders mixed image and non-image files', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'photo.png',
        mimetype: 'image/png',
        data: MOCK_PNG_DATA,
      },
      {
        name: 'report.pdf',
        mimetype: 'application/pdf',
        data: MOCK_PDF_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(screen.getByText('Zookeeper Files (2)')).toBeInTheDocument()
    // Image file
    expect(screen.getByText('photo.png')).toBeInTheDocument()
    expect(screen.getByAltText('photo.png')).toBeInTheDocument()
    // Non-image file
    expect(screen.getByText('report.pdf')).toBeInTheDocument()
  })

  test('creates object URLs for all files on mount', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'image.png',
        mimetype: 'image/png',
        data: MOCK_PNG_DATA,
      },
      {
        name: 'doc.pdf',
        mimetype: 'application/pdf',
        data: MOCK_PDF_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    expect(createObjectURLMock).toHaveBeenCalledTimes(2)
  })

  test('revokes object URLs on unmount', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'image.png',
        mimetype: 'image/png',
        data: MOCK_PNG_DATA,
      },
    ]

    const { unmount } = render(<FilesSnapshot files={files} />)
    unmount()

    expect(revokeObjectURLMock).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['reasoning snapshots', FilesSnapshot],
    ['final attachments', ExportDownloadFiles],
  ])('opens %s in a preview instead of downloading', (_label, Component) => {
    const file: MlCopilotFile = {
      name: 'clickable-image.png',
      mimetype: 'image/png',
      data: MOCK_PNG_DATA,
    }
    const download = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    render(<Component files={[file]} />)

    const trigger = screen.getByRole('button', { name: file.name })
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    fireEvent.click(trigger)

    const dialog = screen.getByRole('dialog', { name: 'Image preview' })
    expect(
      within(dialog).getByRole('img', { name: 'Attachment preview' })
    ).toBeInTheDocument()
    expect(download).not.toHaveBeenCalled()

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close preview' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    fireEvent.click(
      screen.getByRole('button', { name: `Download ${file.name}` })
    )
    expect(download).toHaveBeenCalledOnce()
    expect(download.mock.instances[0]).toHaveAttribute('download', file.name)
    expect(download.mock.instances[0]).toHaveAttribute(
      'href',
      screen.getByAltText(file.name).getAttribute('src')
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('reports a failed copy without opening or downloading the snapshot', async () => {
    const file = {
      name: 'snapshot.png',
      mimetype: 'image/png',
      data: MOCK_PNG_DATA,
    }
    const error = vi.spyOn(toast, 'error').mockReturnValue('error')
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click')
    vi.spyOn(OffscreenCanvas.prototype, 'getContext').mockReturnValue(null)
    render(<FilesSnapshot files={[file]} />)
    const image = screen.getByRole('img', { name: file.name })
    Object.defineProperty(image, 'naturalWidth', { value: 1 })
    fireEvent.contextMenu(image)
    fireEvent.click(await screen.findByRole('button', { name: /Copy image/ }))

    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith('Failed to copy image to clipboard.')
    )
    expect(download).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('keeps downloading available when an image cannot be displayed', () => {
    const file: MlCopilotFile = {
      name: 'broken.png',
      mimetype: 'image/png',
      data: [0],
    }
    const download = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    render(<FilesSnapshot files={[file]} />)

    fireEvent.error(screen.getByAltText(file.name))
    expect(
      screen.queryByRole('img', { name: file.name })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByTitle(`Click to download ${file.name}`))
    expect(download).toHaveBeenCalledOnce()
    expect(download.mock.instances[0]).toHaveAttribute('download', file.name)
  })

  test('non-image file has download button with correct title', () => {
    const files: MlCopilotFile[] = [
      {
        name: 'clickable-doc.pdf',
        mimetype: 'application/pdf',
        data: MOCK_PDF_DATA,
      },
    ]

    render(<FilesSnapshot files={files} />)

    const fileButton = screen.getByTitle('Click to download clickable-doc.pdf')
    expect(fileButton).toBeInTheDocument()
    expect(fileButton.tagName).toBe('BUTTON')
  })
})

describe('Thinking', () => {
  const activity = (
    payload: ZookeeperActivity & { arguments?: string; output?: string }
  ): MlCopilotServerMessage => ({ activity: payload })

  test('shows a single tool without an empty disclosure', () => {
    const thoughts: MlCopilotServerMessage[] = [
      activity({ kind: 'commentary', text: 'Checking the project.' }),
      {
        reasoning: {
          type: 'markdown',
          content: 'The project contains one KCL file.',
        },
      },
      {
        reasoning: {
          type: 'text',
          content: 'Reading main.kcl',
        },
      },
      activity({
        kind: 'tool',
        call_id: 'call-1',
        name: 'read_project_file',
        status: 'started',
        label: 'Read main.kcl',
        arguments: '{"path":"main.kcl","contents":"SECRET_KCL_CONTENT"}',
      }),
    ]
    const view = () => (
      <Thinking
        thoughts={thoughts}
        isDone={false}
        onlyShowImmediateThought={false}
      />
    )
    const { rerender } = render(view())

    expect(screen.getByText('Checking the project.')).toBeVisible()
    expect(screen.getByText('Read main.kcl · Running')).toBeVisible()
    expect(
      screen.getByText('Read main.kcl · Running').closest('details')
    ).toBeNull()
    expect(screen.queryByText('Reasoning summary')).not.toBeInTheDocument()
    expect(
      screen.queryByText('The project contains one KCL file.')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Reading main.kcl')).not.toBeInTheDocument()
    const activityView = screen.getByTestId('ml-response-thinking-view')
    expect(activityView).not.toHaveStyle({ maxHeight: '20lh' })
    expect(activityView).toHaveClass('overflow-visible')
    expect(activityView).not.toHaveClass('border', 'shadow-md')

    thoughts.push(
      activity({
        kind: 'tool',
        call_id: 'call-1',
        name: 'read_project_file',
        status: 'completed',
        output: 'Found main.kcl',
        ok: true,
      })
    )
    rerender(view())

    const toolRow = screen.getByText('Read main.kcl')
    expect(toolRow).toBeVisible()
    expect(toolRow.closest('details')).toBeNull()
    expect(screen.queryByText('Arguments')).not.toBeInTheDocument()
    expect(screen.queryByText('SECRET_KCL_CONTENT')).not.toBeInTheDocument()
    expect(screen.queryByText('Found main.kcl')).not.toBeInTheDocument()
  })

  test('keeps named skill calls distinct inside a concise action summary', () => {
    const tools = [
      ['skill-1', 'activate_skill', 'Activating skill: kcl-modeling'],
      ['skill-2', 'activate_skill', 'Activating skill: kcl-knowledge'],
      [
        'skill-3',
        'activate_skill',
        'Activating skill: kcl-mechanical-engineering',
      ],
      ['selections', 'read_user_selections', 'Read user selections'],
      ['files', 'list_user_files', 'Listed project files and attachments'],
    ] as const

    render(
      <Thinking
        thoughts={tools.map(([call_id, name, label]) =>
          activity({ kind: 'tool', call_id, name, label, status: 'completed' })
        )}
        isDone={true}
        onlyShowImmediateThought={false}
      />
    )

    const summary = screen.getByText(
      'Activated 3 skills, read user selections, listed project files'
    )
    const group = summary.closest('details')
    expect(group).toHaveAttribute('open')
    expect(screen.getByText('Activating skill: kcl-modeling')).toBeVisible()
    expect(screen.getByText('Activating skill: kcl-knowledge')).toBeVisible()
    expect(
      screen.getByText('Activating skill: kcl-mechanical-engineering')
    ).toBeVisible()

    fireEvent.click(summary)
    expect(group).not.toHaveAttribute('open')
    expect(screen.getByText('Activating skill: kcl-modeling')).not.toBeVisible()
  })

  test('opens tool batches by default and preserves manual collapse as events arrive', () => {
    const thoughts: MlCopilotServerMessage[] = [
      activity({ kind: 'commentary', text: 'Inspecting the project.' }),
      activity({
        kind: 'tool',
        call_id: 'read-1',
        name: 'read_project_file',
        status: 'started',
        label: 'Read main.kcl',
        arguments: '{"path":"main.kcl"}',
      }),
      activity({
        kind: 'tool',
        call_id: 'read-1',
        name: 'read_project_file',
        status: 'completed',
        output: 'Found main.kcl',
        ok: true,
      }),
      activity({
        kind: 'tool',
        call_id: 'write-1',
        name: 'write_project_file',
        status: 'completed',
        label: 'Edited main.kcl',
        output: 'Wrote main.kcl',
        ok: true,
      }),
      {
        reasoning: {
          type: 'updated_project_file',
          file_name: 'main.kcl',
          content: 'thickness = 4',
        },
      },
    ]
    const view = (isDone = false) => (
      <Thinking
        thoughts={thoughts}
        isDone={isDone}
        onlyShowImmediateThought={false}
      />
    )
    const { rerender } = render(view())

    const groupSummary = screen.getByText('Read files, edited files')
    const group = groupSummary.closest('details')
    expect(group).toHaveAttribute('open')
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    expect(screen.getByText('Edited main.kcl')).toBeVisible()

    thoughts.push(
      activity({ kind: 'commentary', text: 'Validating the model.' })
    )
    rerender(view())

    expect(group).toHaveAttribute('open')
    expect(screen.getByText('Validating the model.')).toBeVisible()
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    fireEvent.click(groupSummary)
    expect(group).not.toHaveAttribute('open')
    expect(screen.getByText('Read main.kcl')).not.toBeVisible()
    expect(screen.getByText('Edited main.kcl')).not.toBeVisible()
    expect(
      screen.getByText('Updated Project File (main.kcl)')
    ).not.toBeVisible()
    expect(screen.queryByText('Wrote main.kcl')).not.toBeInTheDocument()

    thoughts.push(
      activity({
        kind: 'tool',
        call_id: 'execute-1',
        name: 'execute_project',
        status: 'completed',
        label: 'Validated project',
        ok: true,
      })
    )
    rerender(view())
    expect(screen.getByText('Validated project')).toBeVisible()
    expect(screen.getByText('Validated project').closest('details')).toBeNull()
    expect(group).not.toHaveAttribute('open')

    rerender(view(true))
    expect(screen.getByText('Validated project')).toBeVisible()
    expect(group).not.toHaveAttribute('open')
  })

  test('labels unfinished tool activity as stopped after an interrupted turn', () => {
    render(
      <Thinking
        thoughts={[
          {
            activity: {
              kind: 'tool',
              call_id: 'call-interrupted',
              name: 'read_project_file',
              status: 'started',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
        ]}
        isDone={true}
        onlyShowImmediateThought={false}
      />
    )

    expect(screen.getByText('Read main.kcl · Stopped')).toBeVisible()
    expect(
      screen.getByText('Read main.kcl · Stopped').closest('details')
    ).toBeNull()
  })

  test('shows thinking after a tool status when markdown reasoning arrives', () => {
    const thoughts: MlCopilotServerMessage[] = [
      {
        reasoning: {
          type: 'text',
          content: 'Checking Constraints',
        },
      },
    ]
    const view = () => (
      <Thinking
        thoughts={thoughts}
        isDone={false}
        onlyShowImmediateThought={true}
      />
    )
    const { rerender } = render(view())

    expect(screen.getByTestId('thinking-immediate')).toHaveTextContent(
      'Checking Constraints'
    )
    expect(screen.queryByLabelText('brain')).not.toBeInTheDocument()

    thoughts.push({
      reasoning: {
        type: 'markdown',
        content: 'Inspecting the constraint relationships.',
      },
    })
    rerender(view())

    expect(screen.getByTestId('thinking-immediate')).toHaveTextContent(
      'Thinking'
    )
    expect(screen.getByLabelText('brain')).toBeInTheDocument()
    expect(screen.queryByText('Checking Constraints')).not.toBeInTheDocument()
  })
})
