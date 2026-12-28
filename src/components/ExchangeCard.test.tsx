import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { ExchangeCard, ResponsesCard } from '@src/components/ExchangeCard'
import type { ZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import { afterEach, describe, expect, test, vi } from 'vitest'

describe('ResponsesCard error messages', () => {
  const detail = 'Another editor saved a newer revision.'
  const error = { error: { detail } }

  test.each([
    { state: 'live', items: [error] },
    {
      state: 'replayed',
      items: [error, { end_of_stream: { whole_response: detail } }],
    },
  ])('shows a repeated error once in a $state reply', ({ items }) => {
    render(
      <ResponsesCard isLastResponse items={items} deltasAggregated={detail} />
    )
    expect(screen.getByText(detail)).toBeInTheDocument()
  })

  test('keeps answer text that adds detail to an error', () => {
    const answer = detail + ' Your change was not saved.'
    render(
      <ResponsesCard
        isLastResponse
        items={[error, { end_of_stream: { whole_response: answer } }]}
        deltasAggregated={answer}
      />
    )
    expect(screen.getByText(detail)).toBeInTheDocument()
    expect(screen.getByText(answer)).toBeInTheDocument()
  })
})

describe('ExchangeCard replay attachments', () => {
  const attachmentRef = {
    prompt_id: '00000000-0000-4000-8000-000000000001',
    seq: 3,
    index: 1,
  }
  const attachmentKey = `${attachmentRef.prompt_id}:${attachmentRef.seq}:${attachmentRef.index}`

  const exchangeProps = {
    request: {
      type: 'user' as const,
      content: 'Use this reference',
      additional_files: [
        {
          name: 'reference.txt',
          mimetype: 'text/plain',
          data: [],
          attachment_ref: attachmentRef,
        },
      ],
    },
    responses: [],
    deltasAggregated: '',
    isLastResponse: true,
  }

  test('loads attachments in the preview dialog and retries failures', async () => {
    const onFetchAttachment = vi.fn()
    const { rerender } = render(
      <ExchangeCard {...exchangeProps} onFetchAttachment={onFetchAttachment} />
    )

    fireEvent.click(screen.getByRole('button', { name: /reference\.txt/ }))
    expect(onFetchAttachment).toHaveBeenCalledOnce()
    expect(onFetchAttachment).toHaveBeenCalledWith(attachmentRef)
    const dialog = screen.getByRole('dialog', { name: 'Text preview' })

    rerender(
      <ExchangeCard
        {...exchangeProps}
        onFetchAttachment={onFetchAttachment}
        attachmentFetches={{
          [attachmentKey]: {
            status: 'error',
            message: 'Attachment unavailable',
          },
        }}
      />
    )
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Attachment unavailable'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    expect(onFetchAttachment).toHaveBeenCalledTimes(2)

    rerender(
      <ExchangeCard
        {...exchangeProps}
        onFetchAttachment={onFetchAttachment}
        attachmentFetches={{
          [attachmentKey]: { status: 'loading' },
        }}
      />
    )

    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Loading attachment…'
    )
    expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull()

    rerender(
      <ExchangeCard
        {...exchangeProps}
        onFetchAttachment={onFetchAttachment}
        attachmentFetches={{
          [attachmentKey]: {
            status: 'loaded',
            file: {
              ...exchangeProps.request.additional_files[0],
              data: Array.from(
                new TextEncoder().encode('First line\nSecond line')
              ),
            },
          },
        }}
      />
    )

    await within(dialog).findByText(/First line/)
    expect(dialog.querySelector('pre')?.textContent).toBe(
      'First line\nSecond line'
    )
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close preview' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /reference\.txt/ })).toBeEnabled()
  })

  test('renders a metadata-only server file without a reasoning message', () => {
    const onFetchAttachment = vi.fn()

    render(
      <ExchangeCard
        {...exchangeProps}
        request={{
          type: 'user',
          content: 'Create a reference image',
          additional_files: [],
        }}
        responses={[
          {
            files: {
              files: [
                {
                  name: 'generated.png',
                  mimetype: 'image/png',
                  data: [],
                  attachment_ref: attachmentRef,
                },
              ],
            },
          },
        ]}
        onFetchAttachment={onFetchAttachment}
      />
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'generated.png: Load attachment',
      })
    )

    expect(onFetchAttachment).toHaveBeenCalledOnce()
    expect(onFetchAttachment).toHaveBeenCalledWith(attachmentRef)
  })

  test('keeps native activity inside a completed card above the final answer', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        request={{ type: 'user', content: 'Inspect the project' }}
        responses={[
          {
            activity: {
              kind: 'commentary',
              text: 'Checking the project.',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'completed',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
          { activity: { kind: 'unknown' } },
          {
            end_of_stream: {
              whole_response: 'The project is ready.',
              started_at: '2026-11-05T10:00:00Z',
              completed_at: '2026-11-05T10:01:14Z',
            },
          },
        ]}
        deltasAggregated="The project is ready."
      />
    )

    const activityToggle = screen.getByRole('button', {
      name: /Worked for 1m 14s View activity/,
    })
    expect(activityToggle).toHaveAttribute('aria-expanded', 'false')
    expect(activityToggle).toHaveClass('bg-transparent', 'border-0')
    expect(activityToggle).not.toHaveClass('zk-activity-card-running')
    expect(activityToggle.querySelector('.zk-activity-pulse')).toBeNull()
    expect(screen.getByText('The project is ready.')).toBeVisible()
    expect(screen.queryByText('Checking the project.')).not.toBeInTheDocument()
    expect(screen.queryByText('Read main.kcl')).not.toBeInTheDocument()

    fireEvent.click(activityToggle)
    const expanded = screen.getByTestId('zookeeper-activity-card')
    expect(expanded).toHaveClass('bg-2', 'border-0')
    expect(expanded).not.toHaveClass('zk-activity-card-running')
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    expect(screen.queryByText(/viewed activity/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Hide activity/ })
    ).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('ml-response-thinking-view')).toHaveTextContent(
      'Checking the project.'
    )
  })

  test('keeps completed legacy reasoning available after an invalid activity frame', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          { reasoning: { type: 'text', content: 'Checking the project.' } },
          { activity: null },
          { end_of_stream: { whole_response: 'Done.' } },
        ]}
        deltasAggregated="Done."
      />
    )

    expect(screen.getByText('Done.')).toBeVisible()
    expect(
      screen.queryByTestId('zookeeper-activity-card')
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('See reasoning'))
    expect(screen.getByText('Checking the project.')).toBeVisible()
  })

  test('starts running activity collapsed with commentary inside the card', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        request={{ type: 'user', content: 'Inspect the project' }}
        responses={[
          {
            activity: {
              kind: 'commentary',
              text: 'Checking the project.',
            } satisfies ZookeeperActivity,
          },
          { reasoning: { type: 'text', content: 'Reading main.kcl' } },
          {
            reasoning: {
              type: 'markdown',
              content: 'The project contains one KCL file.',
            },
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'started',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
        ]}
      />
    )

    expect(
      screen.getByRole('button', { name: /View activity/ })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Checking the project.')).toBeVisible()
    const activityCard = screen.getByTestId('zookeeper-activity-card')
    expect(activityCard).toHaveClass('bg-2', 'zk-activity-card-running')
    expect(activityCard.querySelector('.zk-activity-pulse')).toHaveClass(
      'h-1',
      'bg-chalkboard-40',
      'dark:bg-chalkboard-30'
    )
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    expect(
      screen.queryByText('Read main.kcl · Running')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Reading main.kcl')).not.toBeInTheDocument()
    expect(
      screen.queryByText('The project contains one KCL file.')
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))
    expect(
      screen.getByRole('button', { name: /Hide activity/ })
    ).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Read main.kcl · Running')).toBeVisible()
    expect(
      screen.getByText('Read main.kcl · Running').closest('details')
    ).toBeNull()
    expect(screen.getByTestId('ml-response-thinking-view')).toHaveClass(
      'overflow-visible'
    )
    expect(screen.getByTestId('ml-response-thinking-view')).toHaveTextContent(
      'Checking the project.'
    )
  })

  test('opens grouped tool rows with one click on View activity', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        request={{ type: 'user', content: 'Inspect the project' }}
        responses={[
          {
            activity: {
              kind: 'commentary',
              text: 'Checking the project.',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'completed',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-2',
              name: 'write_project_file',
              status: 'completed',
              label: 'Edited main.kcl',
            } satisfies ZookeeperActivity,
          },
        ]}
      />
    )

    expect(screen.queryByText('Read main.kcl')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))

    expect(screen.getByText('Read main.kcl')).toBeVisible()
    expect(screen.getByText('Edited main.kcl')).toBeVisible()
    expect(
      screen.getByText('Read files, edited files').closest('details')
    ).toHaveAttribute('open')
  })

  test('keeps the manual edit notice inside expanded activity', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        request={{ type: 'user', content: 'Inspect the project' }}
        responses={[
          {
            info: {
              text: 'Manual edits detected since the last Zookeeper state.',
            },
          },
          {
            activity: {
              kind: 'commentary',
              text: 'Checking the project.',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'completed',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
        ]}
      />
    )

    expect(screen.getByText('Checking the project.')).toBeVisible()
    expect(
      screen.queryByTestId('ml-response-info-chat-bubble')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Project files changed since Zookeeper last ran. Using the current files.'
      )
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))

    const activityCard = screen.getByTestId('zookeeper-activity-card')
    const notice = screen.getByTestId('zookeeper-manual-edit-notice')
    expect(activityCard).toContainElement(notice)
    expect(notice).toHaveTextContent(
      'Project files changed since Zookeeper last ran. Using the current files.'
    )
    const activityText = activityCard.textContent ?? ''
    expect(activityText.indexOf('Checking the project.')).toBeLessThan(
      activityText.indexOf('Project files changed')
    )
    expect(activityText.indexOf('Project files changed')).toBeLessThan(
      activityText.indexOf('Read main.kcl')
    )
  })

  test('shows a tool label beneath the placeholder without exposing legacy reasoning', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'started',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
          { reasoning: { type: 'text', content: 'Internal model text' } },
        ]}
      />
    )

    expect(screen.getByText('Working…')).toBeVisible()
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    expect(screen.queryByText('Internal model text')).not.toBeInTheDocument()
  })

  test('keeps attachment warnings in activity after tool updates arrive', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          {
            activity: {
              kind: 'warning',
              text: 'Some files were not supported and will be ignored: bad.xyz',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'started',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
          { reasoning: { type: 'text', content: 'Reading project files...' } },
        ]}
      />
    )

    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Some files were not supported and will be ignored: bad.xyz'
    )
    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))

    expect(screen.getByRole('note')).toHaveTextContent(
      'Some files were not supported and will be ignored: bad.xyz'
    )
    expect(screen.getByText(/Read main\.kcl/)).toBeVisible()
    expect(
      screen.queryByText('Reading project files...')
    ).not.toBeInTheDocument()
  })

  test('keeps the warning panel visible after the answer arrives', () => {
    const warning = 'One attachment could not be opened.'
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          {
            activity: {
              kind: 'warning',
              text: warning,
            } satisfies ZookeeperActivity,
          },
          { end_of_stream: { whole_response: 'Done.' } },
        ]}
        deltasAggregated="Done."
      />
    )

    const toggle = screen.getByRole('button', { name: /View activity/ })
    expect(toggle).toHaveTextContent(warning)
    expect(toggle).toHaveClass('bg-2', 'border-0')
  })

  test('keeps a plain-text attachment warning from the older stream', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          {
            reasoning: {
              type: 'text',
              content:
                '⚠️ Some files were not supported and will be ignored: bad.xyz',
            },
          },
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'started',
            } satisfies ZookeeperActivity,
          },
        ]}
      />
    )

    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Some files were not supported and will be ignored: bad.xyz'
    )
    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))

    expect(screen.getByRole('note')).toHaveTextContent(
      'Some files were not supported and will be ignored: bad.xyz'
    )
  })

  test('keeps the context-loss warning after structured activity arrives', () => {
    const warning =
      'OpenAI compaction failed. Trying a summary of recent history; some older context may be lost.'
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          { reasoning: { type: 'text', content: warning } },
          {
            activity: {
              kind: 'commentary',
              text: 'Summarizing recent history.',
            },
          },
        ]}
      />
    )

    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      warning
    )
    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))
    expect(screen.getByRole('note')).toHaveTextContent(warning)
  })

  test('shows commentary after a tool starts in the same card', () => {
    render(
      <ExchangeCard
        {...exchangeProps}
        responses={[
          {
            activity: {
              kind: 'tool',
              call_id: 'call-1',
              name: 'read_project_file',
              status: 'started',
              label: 'Read main.kcl',
            } satisfies ZookeeperActivity,
          },
          {
            activity: {
              kind: 'commentary',
              text: 'Checking the project.',
            } satisfies ZookeeperActivity,
          },
        ]}
      />
    )

    expect(screen.getAllByTestId('zookeeper-activity-card')).toHaveLength(1)
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Checking the project.'
    )
    expect(screen.queryByText('Read main.kcl')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))
    expect(screen.getByTestId('ml-response-thinking-view')).toHaveTextContent(
      'Checking the project.'
    )
    expect(screen.getByText('Read main.kcl · Running')).toBeVisible()
  })

  test('switches from legacy reasoning to native activity and collapses it on completion', () => {
    const legacyResponses = [
      { reasoning: { type: 'text' as const, content: 'Reading the project.' } },
      { activity: { kind: 'unknown' } },
    ]
    const activity = (payload: ZookeeperActivity) => ({ activity: payload })
    const first = activity({
      kind: 'commentary',
      text: 'Inspecting the project.',
    })
    const tool = activity({
      kind: 'tool',
      call_id: 'call-1',
      name: 'read_project_file',
      status: 'completed',
      label: 'Read main.kcl',
    })
    const second = activity({
      kind: 'commentary',
      text: 'Building the bracket.',
    })
    const validation = activity({
      kind: 'tool',
      call_id: 'call-2',
      name: 'validate_project_file',
      status: 'completed',
      label: 'Validated main.kcl',
    })
    const request = { type: 'user' as const, content: 'Build a bracket' }
    const { rerender } = render(
      <ExchangeCard {...exchangeProps} request={request} responses={[]} />
    )

    expect(screen.getByTestId('ml-response-chat-bubble-thinking')).toBeVisible()
    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={legacyResponses}
      />
    )
    expect(screen.getByTestId('ml-response-thinking-view')).toHaveTextContent(
      'Reading the project.'
    )
    expect(screen.queryByTestId('zookeeper-activity-card')).toBeNull()

    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={[...legacyResponses, first]}
      />
    )
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Inspecting the project.'
    )
    expect(screen.queryByTestId('ml-response-chat-bubble-thinking')).toBeNull()
    expect(screen.queryByTestId('ml-response-thinking-view')).toBeNull()
    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={[...legacyResponses, first, tool]}
      />
    )
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Inspecting the project.'
    )
    expect(screen.getByText('Read main.kcl')).toBeVisible()
    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={[...legacyResponses, first, tool, second]}
      />
    )
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Building the bracket.'
    )
    expect(screen.queryByText('Read main.kcl')).not.toBeInTheDocument()
    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={[...legacyResponses, first, tool, second, validation]}
      />
    )

    expect(screen.getAllByTestId('zookeeper-activity-card')).toHaveLength(1)
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Building the bracket.'
    )
    expect(
      screen.queryByText('Inspecting the project.')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Read main.kcl')).not.toBeInTheDocument()
    expect(screen.getByText('Validated main.kcl')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /View activity/ }))
    const history =
      screen.getByTestId('ml-response-thinking-view').textContent ?? ''
    expect(history.indexOf('Inspecting the project.')).toBeLessThan(
      history.indexOf('Read main.kcl')
    )
    expect(history.indexOf('Read main.kcl')).toBeLessThan(
      history.indexOf('Building the bracket.')
    )
    expect(history.indexOf('Building the bracket.')).toBeLessThan(
      history.indexOf('Validated main.kcl')
    )

    rerender(
      <ExchangeCard
        {...exchangeProps}
        request={request}
        responses={[
          ...legacyResponses,
          first,
          tool,
          second,
          validation,
          {
            end_of_stream: {
              whole_response: 'The bracket is ready.',
              started_at: '2026-11-05T10:00:00Z',
              completed_at: '2026-11-05T10:01:14Z',
            },
          },
        ]}
        deltasAggregated="The bracket is ready."
      />
    )

    expect(
      screen.getByRole('button', {
        name: /Worked for 1m 14s View activity/,
      })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('The bracket is ready.')).toBeVisible()
  })
})

describe('ExchangeCard activity after replay', () => {
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  test.each([
    {},
    { started_at: '2026-07-15T12:00:00.000Z' },
    { completed_at: '2026-07-15T12:01:00.000Z' },
  ])(
    'omits unknown completed durations and retains the known turn start: %j',
    (timestamps) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-07-15T12:01:00.000Z'))
      render(
        <ExchangeCard
          request={{ type: 'user', content: 'Add a hole' }}
          responses={[
            {
              activity: {
                kind: 'commentary',
                text: 'Checking constraints',
              } satisfies ZookeeperActivity,
            },
            { end_of_stream: { whole_response: 'Done.', ...timestamps } },
          ]}
          deltasAggregated="Done."
          startedAt={new Date('2026-07-15T12:00:00.000Z')}
          isLastResponse
        />
      )

      expect(
        screen.getByRole('button', { name: 'Worked View activity' })
      ).toBeVisible()
      expect(screen.getByText('1 minute ago')).toBeVisible()
    }
  )

  test.each([
    { info: { text: 'Message canceled by user.' } },
    { error: { detail: 'Request failed.' } },
  ])('stops the activity timer for a terminal notice: %j', (notice) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-15T12:01:00.000Z'))
    render(
      <ExchangeCard
        request={{ type: 'user', content: 'Add a hole' }}
        responses={[
          {
            activity: {
              kind: 'commentary',
              text: 'Checking constraints',
            } satisfies ZookeeperActivity,
          },
          notice,
        ]}
        deltasAggregated=""
        startedAt={new Date('2026-07-15T12:00:00.000Z')}
        isLastResponse={true}
      />
    )

    const activityToggle = screen.getByRole('button', {
      name: /Worked for 1m 0s View activity/,
    })
    expect(activityToggle).toHaveAttribute('aria-expanded', 'false')
    expect(activityToggle).toHaveClass('bg-2', 'border-0')
    expect(screen.queryByTestId('thinking-immediate')).not.toBeInTheDocument()
    expect(screen.queryByText('Checking constraints')).not.toBeInTheDocument()
    fireEvent.click(activityToggle)
    expect(screen.getByText('Checking constraints')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Worked for 1m 0s Hide activity/ })
    ).toHaveAttribute('aria-expanded', 'true')

    act(() => {
      vi.advanceTimersByTime(120_000)
    })

    expect(
      screen.getByRole('button', { name: /Worked for 1m 0s Hide activity/ })
    ).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)
  })
})
