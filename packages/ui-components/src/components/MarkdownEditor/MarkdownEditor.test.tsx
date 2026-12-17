import {
  defaultNormalizeMarkdownLinkHref,
  MarkdownEditor,
  type MarkdownEditorActionName,
  type MarkdownEditorActions,
  normalizeMarkdownEditorValue,
} from '@kittycad/ui-components'
import type { Editor } from '@tiptap/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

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

    const element = (await screen.findByTestId(
      'markdown-editor'
    )) as HTMLElement & { editor: Editor }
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
    const element = (await screen.findByTestId(
      'markdown-editor'
    )) as HTMLElement & { editor: Editor }
    const { editor } = element
    act(() => {
      editor.commands.setTextSelection({ from: 5, to: 13 })
      editor.view.pasteText('https://zoo.dev/docs')
    })

    expect(element).toHaveTextContent('See https://zoo.dev/docs here.')
  })

  it('restores a draft after pasting Markdown with headings and lists', async () => {
    const onChange = vi.fn()
    const { unmount } = render(
      <MarkdownEditor id="description" value="" onChange={onChange} />
    )
    const element = (await screen.findByTestId(
      'markdown-editor'
    )) as HTMLElement & { editor: Editor }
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
