import { openPane } from '@e2e/playwright/lib/paneSupport'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

export const toNormalizedCode = (text: string) => {
  return text.replace(/\s+/g, '')
}

export const editorSelector = '[role="textbox"][data-language="kcl"]'

export async function openKclCodePanel(page: Page) {
  await openPane(page, 'code')

  // Code Mirror lazy loads text! Wowza! Let's force-load the text for tests.
  await page.locator(editorSelector).evaluate((element) => {
    if (!(element instanceof HTMLElement))
      throw new Error('Expected a KCL editor')
    const editorView = window.EditorView.findFromDOM(element)
    if (!editorView) throw new Error('The Code pane has no mounted editor')
    editorView.dispatch({
      selection: {
        anchor: editorView.state.doc.length,
      },
      scrollIntoView: true,
    })
  })
}

export async function pollEditorLinesSelectedLength(page: Page, lines: number) {
  return expect
    .poll(async () => {
      const lines = await page.locator('.cm-activeLine').all()
      return lines.length
    })
    .toBe(lines)
}
