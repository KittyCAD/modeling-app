import { Popover } from '@headlessui/react'
import type { MarkdownEditorActions } from '@kittycad/ui-components'
import { PublishControl } from '@src/lib/publishing/PublishControl'
import {
  PublishDialog,
  type PublishDraft,
} from '@src/lib/publishing/PublishDialog'
import type { CurrentProjectPublicationDetails } from '@src/lib/publishing/publication'
import { Editor } from '@tiptap/core'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const category = {
  id: 'robotics',
  slug: 'robotics',
  display_name: 'Robotics',
  description: 'Robotics projects',
  sort_order: 1,
}
const archivedSpringId = '3bd6fb75-c6f6-413e-83f6-e93b6076ae0c'
const retiredWinterId = 'retired-winter-makeathon'
const activeMakeathon = {
  id: 'current-makeathon',
  slug: 'makeathon',
  display_name: 'Makeathon',
  description: 'Entries for the current event',
  sort_order: 230,
}
const additionalCategoryMessage =
  'Choose at least one additional category for your "Makeathon" submission.'

function makePublicationDetails(
  publicationStatus: CurrentProjectPublicationDetails['publicationStatus']
): CurrentProjectPublicationDetails {
  return {
    projectId: 'project-existing',
    publicationStatus,
    title: 'Bracket',
    description: 'A mounting bracket.',
    categoryIds: ['robotics'],
    updatedAt: '2026-04-09T15:00:00Z',
  }
}

describe('PublishDialog', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockImplementation(async () =>
          Response.json({ items: [category], next_page: null })
        )
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('accepts a saved username on refocus and keeps the draft', async () => {
    let username: string | undefined
    const getProfile = vi.fn(() => Response.json({ username }))
    vi.mocked(fetch).mockImplementation(async (input) =>
      String(input).endsWith('/user')
        ? getProfile()
        : Response.json({ items: [category], next_page: null })
    )
    render(
      <PublishControl
        workflow={{ loadDetails: async () => null, submit: vi.fn() }}
        draftKey="bracket"
        disabled={false}
        token="test-token"
        isCheckingUser={false}
        willCloneProjectToCloud={false}
        accountUrl="https://zoo.dev/account"
        projectStatus={null}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await screen.findByRole('checkbox', { name: /Robotics/ })
    expect(getProfile).toHaveBeenCalledTimes(1)
    const submit = screen.getByRole('button', { name: 'Submit for review' })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Title*'), {
      target: { value: 'My bracket' },
    })

    username = 'zoonaut'
    fireEvent.focus(window)

    await waitFor(() => expect(submit).toBeEnabled())
    expect(screen.getByLabelText('Title*')).toHaveValue('My bracket')
  })

  it('restores an edited draft when reopened and clears it after submission', async () => {
    let draft: PublishDraft = {}
    const onSubmit = vi.fn().mockResolvedValue(true)
    const dialog = () => (
      <Popover>
        <PublishDialog
          draft={draft}
          onDraftChange={(update) => {
            draft = typeof update === 'function' ? update(draft) : update
          }}
          onSubmit={onSubmit}
          accountUrl="https://zoo.dev/account"
          publicationDetails={makePublicationDetails('draft')}
        />
      </Popover>
    )
    const firstOpen = render(dialog())
    const element = await screen.findByTestId(
      'publish-project-description-editor'
    )
    if (!('editor' in element) || !(element.editor instanceof Editor)) {
      throw new Error('Missing project description editor')
    }
    const { editor } = element
    act(() => {
      editor.commands.selectAll()
      editor.commands.insertContent('My draft description.')
    })
    fireEvent.change(screen.getByLabelText('Title*'), {
      target: { value: 'My draft title' },
    })
    const checkbox = await screen.findByRole('checkbox', { name: /Robotics/ })
    fireEvent.click(checkbox)
    fireEvent.click(checkbox)
    firstOpen.unmount()

    render(dialog())
    expect(screen.getByLabelText('Title*')).toHaveValue('My draft title')
    expect(
      screen.getByTestId('publish-project-description-editor')
    ).toHaveTextContent('My draft description.')
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Submit for review' })
      ).toBeEnabled()
    )
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }))
    await waitFor(() => expect(draft).toEqual({}))
    expect(onSubmit).toHaveBeenCalledWith({
      title: 'My draft title',
      description: 'My draft description.',
      categoryIds: ['robotics'],
    })
  })

  it('shows Aquarium review feedback and republishing guidance', () => {
    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
          projectStatus={{
            publicationStatus: 'changes_requested',
            feedback: 'Add another view.',
          }}
        />
      </Popover>
    )

    const aquariumStatus = screen.getByTestId('publish-dialog-aquarium-status')
    expect(aquariumStatus).toHaveTextContent('Aquarium status')
    expect(aquariumStatus).toHaveTextContent('Changes requested')
    expect(aquariumStatus).toHaveTextContent('Reviewer feedback')
    expect(aquariumStatus).toHaveTextContent('Add another view.')
    expect(aquariumStatus).toHaveTextContent(
      'Republishing will put the project back into the review queue.'
    )
  })

  it.each(['private', 'draft'] as const)(
    'treats a %s cloud project as never submitted',
    (publicationStatus) => {
      render(
        <Popover>
          <PublishDialog
            onSubmit={vi.fn()}
            accountUrl="https://zoo.dev/account"
            publicationDetails={makePublicationDetails(publicationStatus)}
          />
        </Popover>
      )

      expect(
        screen.queryByText(/This project was last submitted for review/)
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: 'Aquarium terms & conditions' })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Submit for review' })
      ).toBeInTheDocument()
    }
  )

  it('shows the prior submission details for a submitted project', () => {
    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
          publicationDetails={makePublicationDetails('pending_review')}
        />
      </Popover>
    )

    expect(
      screen.getByText(/This project was last submitted for review/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Update submission' })
    ).toBeInTheDocument()
  })

  it('discloses when publishing creates a new project in Personal Cloud', () => {
    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
          willCloneProjectToCloud={true}
        />
      </Popover>
    )

    const cloudCloneWarning = screen.getByText(
      /Publishing creates a new project in Personal Cloud/
    )
    expect(cloudCloneWarning).toBeInTheDocument()
    expect(
      screen.getByText(/This will also be used as the project title/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Projects API/)).not.toBeInTheDocument()
  })

  it('registers the description editor with the Markdown keymap while focused', async () => {
    const unregisterActions = vi.fn()
    const registerActions = vi.fn((actions: MarkdownEditorActions) => {
      void actions
      return unregisterActions
    })
    const focusScope = {
      onFocus: vi.fn(),
      onBlur: vi.fn(),
    }

    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
          markdownEditorKeymap={{ focusScope, registerActions }}
        />
      </Popover>
    )

    const editor = await screen.findByTestId(
      'publish-project-description-editor'
    )
    fireEvent.focus(editor)

    await waitFor(() => {
      expect(focusScope.onFocus).toHaveBeenCalledTimes(1)
      expect(registerActions).toHaveBeenCalledTimes(1)
    })
    expect(registerActions.mock.calls[0][0]).toMatchObject({
      setLink: expect.any(Function),
    })

    fireEvent.blur(editor)

    await waitFor(() => {
      expect(unregisterActions).toHaveBeenCalledTimes(1)
      expect(focusScope.onBlur).toHaveBeenCalledTimes(1)
    })
  })

  it('shows every active category and hides inactive categories', async () => {
    const categories = Array.from({ length: 18 }, (_, index) => ({
      ...category,
      id: `category-${index}`,
      slug: `category-${index}`,
      display_name: `Category ${index}`,
      sort_order: index,
      is_active: true,
    }))
    categories.push({
      ...category,
      id: 'inactive-makeathon',
      slug: 'makeathon',
      display_name: 'Inactive Makeathon',
      sort_order: 19,
      is_active: false,
    })
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ items: categories, next_page: null })
    )

    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
        />
      </Popover>
    )

    expect(await screen.findByText('Category 17')).toBeVisible()
    expect(screen.getAllByRole('checkbox')).toHaveLength(18)
    expect(screen.queryByText('Inactive Makeathon')).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        cache: 'no-cache',
        signal: expect.any(AbortSignal),
      })
    )
  })

  it('makes categories from later pages available for publishing', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ items: [], next_page: 'more' }))
      .mockResolvedValueOnce(
        Response.json({ items: [category], next_page: null })
      )

    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
        />
      </Popover>
    )

    expect(
      await screen.findByRole('checkbox', { name: /Robotics/ })
    ).toBeVisible()
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/projects/categories?page_token=more'),
      expect.objectContaining({
        cache: 'no-cache',
        signal: expect.any(AbortSignal),
      })
    )
  })

  it('shows an error instead of partial categories when a later page fails', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ items: [category], next_page: 'more' })
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Categories unavailable' }, { status: 503 })
      )

    render(
      <Popover>
        <PublishDialog
          onSubmit={vi.fn()}
          accountUrl="https://zoo.dev/account"
        />
      </Popover>
    )

    expect(await screen.findByText('Categories unavailable')).toBeVisible()
    expect(
      screen.queryByRole('checkbox', { name: /Robotics/ })
    ).not.toBeInTheDocument()
  })

  it('keeps the one-category minimum for ordinary submissions', async () => {
    const onSubmit = vi.fn().mockResolvedValue(true)
    render(
      <Popover>
        <PublishDialog
          onSubmit={onSubmit}
          accountUrl="https://zoo.dev/account"
          publicationDetails={{
            ...makePublicationDetails('draft'),
            categoryIds: [],
          }}
        />
      </Popover>
    )

    const robotics = await screen.findByRole('checkbox', { name: /Robotics/ })
    const submit = screen.getByRole('button', { name: 'Submit for review' })
    fireEvent.click(submit)
    expect(screen.getByText('Select at least one category.')).toBeVisible()
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.click(robotics)
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledWith({
      title: 'Bracket',
      description: 'A mounting bracket.',
      categoryIds: [category.id],
    })
    await waitFor(() => expect(submit).toBeEnabled())
  })

  it.each([
    { entry: 'a new submission', categoryIds: [] },
    {
      entry: 'an archived Spring entry',
      categoryIds: [archivedSpringId, retiredWinterId],
    },
  ])(
    'requires another active category when $entry selects the current Makeathon',
    async ({ categoryIds }) => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({
          items: [
            category,
            {
              ...activeMakeathon,
              id: archivedSpringId,
              description: 'Entries from the archived Spring event',
              sort_order: activeMakeathon.sort_order - 1,
              is_active: false,
            },
            activeMakeathon,
          ],
          next_page: null,
        })
      )
      const onSubmit = vi.fn().mockResolvedValue(false)
      const publicationDetails = makePublicationDetails(
        categoryIds.length ? 'published' : 'draft'
      )
      render(
        <Popover>
          <PublishDialog
            onSubmit={onSubmit}
            accountUrl="https://zoo.dev/account"
            publicationDetails={{ ...publicationDetails, categoryIds }}
          />
        </Popover>
      )

      const currentMakeathon = await screen.findByRole('checkbox', {
        name: /Makeathon Entries for the current event/,
      })
      expect(screen.getAllByRole('checkbox', { name: /Makeathon/ })).toEqual([
        currentMakeathon,
      ])
      expect(currentMakeathon).not.toBeChecked()
      const robotics = screen.getByRole('checkbox', { name: /Robotics/ })
      const submit = screen.getByRole('button', {
        name: /Submit for review|Update submission/,
      })
      fireEvent.click(currentMakeathon)
      expect(screen.getByText(additionalCategoryMessage)).toBeVisible()
      expect(submit).toBeDisabled()
      expect(onSubmit).not.toHaveBeenCalled()

      fireEvent.click(robotics)
      expect(
        screen.queryByText(additionalCategoryMessage)
      ).not.toBeInTheDocument()
      expect(submit).toBeEnabled()
      fireEvent.click(submit)
      expect(onSubmit).toHaveBeenCalledWith({
        title: publicationDetails.title,
        description: publicationDetails.description,
        categoryIds: [...categoryIds, activeMakeathon.id, category.id],
      })
      await waitFor(() => expect(submit).toBeEnabled())

      fireEvent.click(robotics)
      expect(screen.getByText(additionalCategoryMessage)).toBeVisible()
      expect(submit).toBeDisabled()
      expect(onSubmit).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    { entry: 'archived Spring', retiredId: archivedSpringId },
    { entry: 'retired Winter', retiredId: retiredWinterId },
  ])(
    'retains the $entry category on a title-only republish',
    async ({ retiredId }) => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ items: [category, activeMakeathon], next_page: null })
      )
      const onSubmit = vi.fn().mockResolvedValue(true)
      render(
        <Popover>
          <PublishDialog
            onSubmit={onSubmit}
            accountUrl="https://zoo.dev/account"
            publicationDetails={{
              ...makePublicationDetails('published'),
              categoryIds: [retiredId],
            }}
          />
        </Popover>
      )

      await screen.findByRole('checkbox', { name: /Robotics/ })
      expect(
        screen.getAllByRole('checkbox', { name: /Makeathon/ })
      ).toHaveLength(1)
      fireEvent.change(screen.getByRole('textbox', { name: /Title/ }), {
        target: { value: 'Updated bracket' },
      })
      const submit = screen.getByRole('button', { name: 'Update submission' })
      fireEvent.click(submit)

      expect(
        screen.queryByText(additionalCategoryMessage)
      ).not.toBeInTheDocument()
      expect(onSubmit).toHaveBeenCalledWith({
        title: 'Updated bracket',
        description: 'A mounting bracket.',
        categoryIds: [retiredId],
      })
      await waitFor(() => expect(submit).toBeEnabled())
    }
  )
})
