import {
  defaultNormalizeMarkdownLinkHref,
  MarkdownEditor,
  type MarkdownEditorActionName,
  type MarkdownEditorActions,
  normalizeMarkdownEditorValue,
} from '@kittycad/ui-components'
import type { Editor } from '@tiptap/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function findEditor() {
  return screen.findByTestId<HTMLElement & { editor: Editor }>(
    'markdown-editor'
  )
}

describe('MarkdownEditor', () => {
  it('renders supported Markdown formatting and strips unsafe Markdown links', async () => {
    render(
      <MarkdownEditor
        id="description"
        value={[
          'A **bold** project with [Zoo](zoo.dev).',
          '',
          '- First point',
          '- Second point',
          '',
          '[Unsafe](javascript:alert(1))',
        ].join('\n')}
        onChange={vi.fn()}
      />
    )

    const editor = await screen.findByTestId('markdown-editor')

    await waitFor(() => {
      expect(editor).toHaveTextContent('A bold project with Zoo.')
    })

    expect(editor.querySelector('strong')).toHaveTextContent('bold')
    expect(
      editor.querySelector('a[href="https://zoo.dev/"]')
    ).toHaveTextContent('Zoo')
    expect(editor.querySelectorAll('li')).toHaveLength(2)
    expect(editor).toHaveTextContent('Unsafe')
    expect(editor.querySelector('a[href^="javascript:"]')).toBeNull()
  })

  it.each([
    ['Bulleted list', 'ul'],
    ['Numbered list', 'ol'],
  ])('formats only the selected soft lines with %s', async (button, tag) => {
    render(
      <MarkdownEditor
        id="description"
        value={
          'Introduction\nEngineering highlights\n**Modular:** Details\nSecond highlight\nConclusion'
        }
        onChange={vi.fn()}
      />
    )

    const element = await findEditor()
    const { editor } = element
    const text = editor.state.doc.textBetween(
      0,
      editor.state.doc.content.size,
      '',
      '\n'
    )
    const from = 1 + text.indexOf('Modular:')
    const to = 1 + text.indexOf('\nConclusion')
    act(() => {
      editor.commands.setTextSelection({ from, to })
    })
    fireEvent.click(screen.getByRole('button', { name: button }))

    expect(Array.from(element.children, (child) => child.localName)).toEqual([
      'p',
      tag,
      'p',
    ])
    expect(element.firstElementChild).toHaveTextContent(
      'IntroductionEngineering highlights'
    )
    expect(element.firstElementChild?.querySelector('br')).toBeInTheDocument()
    expect(
      Array.from(element.querySelectorAll('li'), (item) => item.textContent)
    ).toEqual(['Modular: Details', 'Second highlight'])
    expect(element.querySelector('li strong')).toHaveTextContent('Modular:')
    expect(element.lastElementChild).toHaveTextContent('Conclusion')
  })

  it('replaces selected text when pasting a URL', async () => {
    render(
      <MarkdownEditor
        id="description"
        value="See old text here."
        onChange={vi.fn()}
      />
    )
    const element = await findEditor()
    const { editor } = element
    act(() => {
      editor.commands.setTextSelection({ from: 5, to: 13 })
      editor.view.pasteText('https://zoo.dev/docs')
    })

    expect(element).toHaveTextContent('See https://zoo.dev/docs here.')
  })

  it('preserves explicit pasted destinations even when the label is a URL', async () => {
    const onChange = vi.fn()
    render(<MarkdownEditor id="description" value="" onChange={onChange} />)
    const { editor } = await screen.findByTestId<
      HTMLElement & { editor: Editor }
    >('markdown-editor')
    act(() => {
      editor.view.pasteText('[zoo.dev](example.com/docs) and [Zoo](zoo.dev)')
    })
    expect(onChange.mock.lastCall?.[0]).toBe(
      '[zoo.dev](https://example.com/docs) and [Zoo](https://zoo.dev/)'
    )
  })

  it('restores a draft after pasting Markdown with headings and lists', async () => {
    const onChange = vi.fn()
    const { unmount } = render(
      <MarkdownEditor id="description" value="" onChange={onChange} />
    )
    const element = await findEditor()
    const markdown = [
      'Inspired by [Kirkland Hall](https://www.vanderbilt.edu/about/history/).',
      '### Engineering Highlights:',
      '* Modular architecture across `parameters.kcl` and `main.kcl`.',
      '### Try these parameters:',
      '* `clearance` adjusts the spinning gap.',
    ].join('\n')

    act(() => {
      element.editor.view.pasteText(markdown)
    })

    expect(onChange).toHaveBeenCalled()
    const draft = onChange.mock.lastCall?.[0]
    unmount()
    render(<MarkdownEditor id="description" value={draft} onChange={vi.fn()} />)

    const reopened = await screen.findByTestId('markdown-editor')
    expect(reopened).toHaveTextContent('Inspired by')
    expect(
      screen.getByRole('heading', { level: 3, name: 'Engineering Highlights:' })
    ).toBeInTheDocument()
    expect(reopened).toHaveTextContent('Modular architecture')
    expect(reopened).toHaveTextContent('Try these parameters:')
    expect(reopened).toHaveTextContent('adjusts the spinning gap.')
  })

  it('normalizes user-entered link URLs to safe hrefs', () => {
    expect(defaultNormalizeMarkdownLinkHref('zoo.dev/docs')).toBe(
      'https://zoo.dev/docs'
    )
    expect(defaultNormalizeMarkdownLinkHref('https://zoo.dev')).toBe(
      'https://zoo.dev/'
    )
    expect(defaultNormalizeMarkdownLinkHref('mailto:hello@zoo.dev')).toBe(
      'mailto:hello@zoo.dev'
    )
    expect(defaultNormalizeMarkdownLinkHref('javascript:alert(1)')).toBeNull()
    expect(defaultNormalizeMarkdownLinkHref('data:text/html,test')).toBeNull()
  })

  it('normalizes Markdown content with the same safe link policy', () => {
    expect(
      normalizeMarkdownEditorValue(
        'A [safe](zoo.dev/docs) link and an [unsafe](javascript:alert(1)) link.'
      )
    ).toBe('A [safe](https://zoo.dev/docs) link and an unsafe link.')
  })

  it('sets required and described-by accessibility attributes', async () => {
    render(
      <MarkdownEditor
        id="description"
        value=""
        onChange={vi.fn()}
        required={true}
        describedBy="description-error"
      />
    )

    const editor = await screen.findByTestId('markdown-editor')
    expect(editor).toHaveAttribute('aria-required', 'true')
    expect(editor).toHaveAttribute('aria-describedby', 'description-error')
  })

  it('uses the toolbar to insert normalized links', async () => {
    const onChange = vi.fn()
    Object.defineProperty(window, 'prompt', {
      configurable: true,
      value: vi.fn(() => 'zoo.dev/docs'),
    })

    render(<MarkdownEditor id="description" value="" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Link' }))

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled()
    })
    expect(onChange.mock.calls.at(-1)?.[0]).toContain(
      '[https://zoo.dev/docs](https://zoo.dev/docs)'
    )
  })

  describe('desktop links', () => {
    beforeEach(() => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron/42')
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('applies a URL to the selection without submitting the surrounding form', async () => {
      const onChange = vi.fn()
      const onSubmit = vi.fn()
      const onKeyDown = vi.fn()
      render(
        <form onSubmit={onSubmit} onKeyDown={onKeyDown}>
          <MarkdownEditor
            id="description"
            value="My Desk"
            onChange={onChange}
          />
          <button type="submit">Publish</button>
        </form>
      )
      const element = await findEditor()
      act(() => {
        element.editor.commands.setTextSelection({ from: 4, to: 8 })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      const input = screen.getByRole('textbox', { name: 'Link URL' })
      expect(input).toHaveFocus()
      fireEvent.change(input, { target: { value: 'zoo.dev/docs' } })
      expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
      expect(onKeyDown).not.toHaveBeenCalled()
      expect(onSubmit).not.toHaveBeenCalled()
      expect(onChange).toHaveBeenLastCalledWith(
        'My [Desk](https://zoo.dev/docs)'
      )
      await waitFor(() => expect(element).toHaveFocus())

      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      // Leave native dialog dismissal to the browser without closing the parent.
      expect(fireEvent.keyDown(input, { key: 'Escape' })).toBe(true)
      expect(onKeyDown).not.toHaveBeenCalled()
      expect(onChange).toHaveBeenCalledTimes(1)
    })

    it('inserts the normalized URL when the description is empty', () => {
      const onChange = vi.fn()
      render(<MarkdownEditor id="description" value="" onChange={onChange} />)
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      const input = screen.getByRole('textbox', { name: 'Link URL' })
      fireEvent.change(input, { target: { value: 'zoo.dev/docs' } })
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      expect(onChange).toHaveBeenLastCalledWith(
        '[https://zoo.dev/docs](https://zoo.dev/docs)'
      )
    })

    it('respects an injected link prompt on desktop', () => {
      const promptForLink = vi.fn(() => null)
      render(
        <MarkdownEditor
          id="description"
          value=""
          onChange={vi.fn()}
          promptForLink={promptForLink}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      expect(promptForLink).toHaveBeenCalledWith('')
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('opens the same URL field from the keymap and can cancel or remove a link', () => {
      const onChange = vi.fn()
      const onActionsChange =
        vi.fn<(actions: MarkdownEditorActions | null) => void>()
      render(
        <MarkdownEditor
          id="description"
          value="[Desk](https://zoo.dev/)"
          onChange={onChange}
          onActionsChange={onActionsChange}
        />
      )
      act(() => {
        expect(onActionsChange.mock.lastCall?.[0]?.setLink()).toBe(true)
      })
      const input = screen.getByRole('textbox', { name: 'Link URL' })
      expect(input).toHaveValue('https://zoo.dev/')
      fireEvent.change(input, { target: { value: 'javascript:alert(1)' } })
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(onChange).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Link' }))
      expect(input).toHaveValue('https://zoo.dev/')
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      expect(onChange).toHaveBeenLastCalledWith('Desk')
    })
  })

  it('exposes editor actions for external keymap integrations', async () => {
    const onChange = vi.fn()
    const actionsRef: { current: MarkdownEditorActions | null } = {
      current: null,
    }

    render(
      <MarkdownEditor
        id="description"
        value=""
        onChange={onChange}
        onActionsChange={(nextActions) => {
          actionsRef.current = nextActions
        }}
        promptForLink={() => 'zoo.dev/docs'}
      />
    )

    await waitFor(() => {
      expect(actionsRef.current).not.toBeNull()
    })

    const actions = actionsRef.current
    if (!actions) {
      throw new Error('Missing Markdown editor actions')
    }

    const actionNames = [
      'toggleBold',
      'toggleItalic',
      'setLink',
      'toggleBulletList',
      'toggleOrderedList',
      'undo',
      'redo',
    ] as const satisfies readonly MarkdownEditorActionName[]

    for (const actionName of actionNames) {
      expect(actions[actionName]).toEqual(expect.any(Function))
    }

    expect(actions.setLink()).toBe(true)
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled()
    })
    expect(onChange.mock.calls.at(-1)?.[0]).toContain(
      '[https://zoo.dev/docs](https://zoo.dev/docs)'
    )
  })
})
