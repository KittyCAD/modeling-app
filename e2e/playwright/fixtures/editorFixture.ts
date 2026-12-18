import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { isArray } from '@src/lib/utils'
import {
  checkIfPaneIsOpen,
  closePane,
  openPane,
} from '@e2e/playwright/lib/paneSupport'
import { sansWhitespace } from '@e2e/playwright/lib/textAssertions'
import {
  editorSelector,
  openKclCodePanel,
  toNormalizedCode,
} from '@e2e/playwright/lib/editorSupport'
import { test } from '@playwright/test'

interface EditorState {
  activeLines: Array<string>
  highlightedCode?: string
  diagnostics: Array<string>
}

export class EditorFixture {
  public page: Page

  private paneButtonTestId = 'code-pane-button'
  private diagnosticsTooltip!: Locator
  private diagnosticsGutterIcon!: Locator
  public codeContent!: Locator
  public activeLine!: Locator
  public lines!: Locator

  constructor(page: Page) {
    this.page = page
    this.codeContent = page.locator('.cm-content[data-language="kcl"]')
    this.diagnosticsTooltip = page.locator('.cm-tooltip-lint')
    this.diagnosticsGutterIcon = page.locator('.cm-lint-marker-error')
    this.activeLine = this.page.locator('.cm-activeLine')
    this.lines = this.page.locator('.cm-line')
  }

  private _expectEditorToContain =
    (not = false) =>
    async (
      code: string | RegExp | string[],
      {
        shouldNormalise = false,
        timeout = 5_000,
      }: { shouldNormalise?: boolean; timeout?: number } = {}
    ) => {
      const wasPaneOpen = await this.checkIfPaneIsOpen()
      if (!wasPaneOpen) {
        await this.openPane()
      }
      const resetPane = async () => {
        if (!wasPaneOpen) {
          await this.closePane()
        }
      }

      await this.scrollToBottom()
      if (isArray(code)) {
        const alternatives = shouldNormalise ? code.map(sansWhitespace) : code
        await expect
          .poll(
            async () => {
              const text = (await this.codeContent.textContent()) ?? ''
              const actual = shouldNormalise ? sansWhitespace(text) : text
              return alternatives.some((expected) => actual.includes(expected))
            },
            {
              timeout,
              message: `Expected editor ${not ? 'not ' : ''}to contain one of: ${code.join(' or ')}`,
            }
          )
          .toBe(!not)
        await resetPane()
        return
      }
      if (!shouldNormalise) {
        const result = not
          ? await expect(this.codeContent).not.toContainText(code, { timeout })
          : await expect(this.codeContent).toContainText(code, { timeout })

        await resetPane()
        return result
      }
      if (typeof code !== 'string') {
        throw new Error(
          'The `shouldNormalise` option does not work with a RegExp value for `code` argument'
        )
      }
      const normalisedCode = code.replaceAll(/\s+/g, '').trim()
      const expectStart = expect.poll(
        async () => {
          const editorText = await this.codeContent.textContent()
          return editorText?.replaceAll(/\s+/g, '').trim()
        },
        {
          timeout,
        }
      )
      if (not) {
        const result = await expectStart.not.toContain(normalisedCode)
        await resetPane()
        return result
      }
      const result = await expectStart.toContain(normalisedCode)
      await resetPane()
      return result
    }
  expectEditor = {
    toContain: this._expectEditorToContain(),
    not: { toContain: this._expectEditorToContain(true) },
    toBe: async (code: string) => {
      const currentCode = await this.getCurrentCode()
      return expect(currentCode).toBe(code)
    },
  }
  getCurrentCode = async () => {
    const isOpen = await this.checkIfPaneIsOpen()
    if (isOpen) {
      await this.scrollToBottom()
      return await this.codeContent.innerText()
    }

    await this.openPane()
    await this.scrollToBottom()
    const code = await this.codeContent.innerText()
    await this.closePane()
    return code
  }
  snapshot = async (options?: { timeout?: number; name?: string }) => {
    const wasPaneOpen = await this.checkIfPaneIsOpen()
    if (!wasPaneOpen) {
      await this.openPane()
    }
    await this.scrollToBottom()
    try {
      // Use expect.poll to implement retry logic
      expect
        .poll(
          async () => {
            const code = await this.codeContent.textContent()
            return code || ''
          },
          { timeout: options?.timeout || 5000 }
        )
        .toMatchSnapshot(options?.name || 'editor-content')
    } finally {
      // Reset pane state if needed
      if (!wasPaneOpen) {
        await this.closePane()
      }
    }
  }
  private _serialiseDiagnostics = async (): Promise<Array<string>> => {
    const diagnostics = await this.diagnosticsGutterIcon.all()
    const diagnosticsContent: string[] = []
    for (const diag of diagnostics) {
      await diag.hover()
      const content = await this.diagnosticsTooltip.allTextContents()
      diagnosticsContent.push(content.join(''))
    }
    return [...new Set(diagnosticsContent)].map((d) => sansWhitespace(d))
  }

  private _getHighlightedCode = async () => {
    const texts = (
      await this.page.getByTestId('hover-highlight').allInnerTexts()
    ).map((s) => s.replace(/\s+/g, '').trim())
    return texts.join('')
  }
  private _getActiveLines = async () =>
    (await this.activeLine.allInnerTexts()).map((l) => l.trim())
  expectActiveLinesToBe = async (lines: Array<string>) => {
    await expect.poll(this._getActiveLines).toEqual(lines.map((l) => l.trim()))
  }
  /** assert all editor state EXCEPT the code content */
  expectState = async (expectedState: EditorState) => {
    await expect
      .poll(async () => {
        const [activeLines, highlightedCode, diagnostics] = await Promise.all([
          this._getActiveLines(),
          this._getHighlightedCode(),
          this._serialiseDiagnostics(),
        ])
        const state: EditorState = {
          activeLines: activeLines.map(sansWhitespace).filter(Boolean),
          highlightedCode: sansWhitespace(highlightedCode),
          diagnostics,
        }
        return state
      })
      .toMatchObject({
        activeLines: expectedState.activeLines.map(sansWhitespace),
        ...(typeof expectedState.highlightedCode !== 'undefined'
          ? { highlightedCode: sansWhitespace(expectedState.highlightedCode) }
          : {}),
        diagnostics: expectedState.diagnostics.map(sansWhitespace),
      })
  }
  replaceCode = async (findCode: string, replaceCode: string) => {
    const lines = await this.page.locator('.cm-line').all()

    let code = (await Promise.all(lines.map((c) => c.textContent()))).join('\n')
    if (!findCode) {
      code = replaceCode
    } else {
      code = code.replace(findCode, replaceCode)
    }
    await this.codeContent.fill(code)
  }
  replaceCodeByTyping = async (findCode: string, replaceCode: string) => {
    if (!(await this.checkIfPaneIsOpen())) {
      await this.openPane()
    }
    await this.codeContent.evaluate(
      (element, { findCode, replaceCode }) => {
        if (!(element instanceof HTMLElement))
          throw new Error('Expected an HTML code editor')
        const editorView = window.EditorView.findFromDOM(element)
        if (!editorView) throw new Error('The Code pane has no mounted editor')
        const currentCode = editorView.state.doc.toString()
        const from = currentCode.indexOf(findCode)
        if (from === -1) {
          throw new Error(`Could not find code to replace: ${findCode}`)
        }
        editorView.dispatch({
          changes: { from, to: from + findCode.length, insert: replaceCode },
        })
      },
      { findCode, replaceCode }
    )
  }
  checkIfPaneIsOpen() {
    return checkIfPaneIsOpen(this.page, this.paneButtonTestId)
  }
  closePane() {
    return closePane(this.page, this.paneButtonTestId)
  }
  openPane() {
    return openPane(this.page, this.paneButtonTestId)
  }
  async scrollToBottom() {
    let nextLineCount = await this.lines.count()
    let currLineCount: number
    do {
      currLineCount = nextLineCount
      await this.lines.last().scrollIntoViewIfNeeded()
      await this.page.waitForTimeout(50)
      nextLineCount = await this.lines.count()
    } while (nextLineCount !== currLineCount)
  }
  async scrollToText(text: string, placeCursor?: boolean) {
    if (!(await this.checkIfPaneIsOpen())) {
      await this.openPane()
    }
    await expect(this.codeContent).not.toBeEmpty()
    return this.codeContent.evaluate(
      (element, args: { text: string; placeCursor?: boolean }) => {
        if (!(element instanceof HTMLElement))
          throw new Error('Expected an HTML code editor')
        const editorView = window.EditorView.findFromDOM(element)
        if (!editorView) throw new Error('The Code pane has no mounted editor')
        const index = editorView.state.doc.toString().indexOf(args.text)
        editorView.focus()
        editorView.dispatch({
          selection: window.EditorSelection.create([
            window.EditorSelection.cursor(index),
          ]),
          effects: [
            window.EditorView.scrollIntoView(
              window.EditorSelection.range(index, index + 1)
            ),
          ],
        })
      },
      { text, placeCursor }
    )
  }
  async selectText(text: string) {
    // First make sure the code pane is open
    const wasPaneOpen = await this.checkIfPaneIsOpen()
    if (!wasPaneOpen) {
      await this.openPane()
    }

    // Use Playwright's built-in text selection on the code content
    // it seems to only select whole divs, which works out to align with syntax highlighting
    // for code mirror, so you can probably select "sketch002 = startSketchOn(XZ)"
    // but less so for exactly "sketch002 = startS"
    await this.codeContent.getByText(text).first().selectText()

    // Reset pane state if needed
    if (!wasPaneOpen) {
      await this.closePane()
    }
  }

  openPaneAndRevealCode = () => openKclCodePanel(this.page)

  async expectNormalizedCode(code: string) {
    const editor = this.page.locator(editorSelector)
    return expect
      .poll(async () => {
        try {
          const text = await editor.textContent()
          return toNormalizedCode(text ?? '')
        } catch (e) {
          console.log(e)
          return ''
        }
      })
      .toContain(toNormalizedCode(code))
  }

  pasteCode = async (code: string) => {
    return test?.step('Paste in KCL code', async () => {
      const editor = this.page.locator(editorSelector)
      await editor.fill(code)
      await this.expectNormalizedCode(code)
    })
  }
}
