import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

async function paneControl(page: Page, testId: string) {
  const button = page.getByTestId(testId)
  const menu = page.getByTestId('view-menu-toggle')
  const openedMenu = !(await button.isVisible()) && (await menu.isVisible())
  if (openedMenu) {
    await menu.click()
    await page.getByText('Panes', { exact: true }).click()
  }
  await expect(button).toBeVisible()
  return { button, menu, openedMenu }
}

function dockedPane(page: Page, testId: string) {
  const id = testId.replace(/-pane-button$/, '')
  return page.locator(
    `[data-pane-visibility="open"][data-pane-dock-id="${id}"]`
  )
}

async function usesDesktopMenu(page: Page, testId: string) {
  const header = page.getByTestId('app-header')
  return (
    (await header.isVisible()) &&
    (await header.getAttribute('data-native-file-menu')) === 'true' &&
    !(await page.getByTestId(testId).isVisible())
  )
}

const paneShortcuts: Record<string, string> = {
  'code-pane-button': 'Shift+c',
  'feature-tree-pane-button': 'Shift+t',
  'files-pane-button': 'Shift+f',
  'variables-pane-button': 'Shift+v',
  'logs-pane-button': 'Shift+l',
  'debug-pane-button': 'Shift+d',
  'ttc-pane-button': 'Control+t',
}

export async function checkIfPaneIsOpen(page: Page, testId: string) {
  if (await usesDesktopMenu(page, testId))
    return dockedPane(page, testId).isVisible()
  const { button, menu, openedMenu } = await paneControl(page, testId)
  const open = (await button.getAttribute('aria-pressed')) === 'true'
  if (openedMenu) await menu.click()
  return open
}

async function setPaneOpen(page: Page, testId: string, open: boolean) {
  if (await usesDesktopMenu(page, testId)) {
    const pane = dockedPane(page, testId)
    if ((await pane.isVisible()) !== open) {
      const shortcut = paneShortcuts[testId]
      if (!shortcut) throw new Error(`No pane shortcut for ${testId}`)
      await page.keyboard.press(shortcut)
    }
    if (open) await expect(pane).toBeVisible()
    else await expect(pane).toBeHidden()
    return
  }
  const { button, menu, openedMenu } = await paneControl(page, testId)
  if (((await button.getAttribute('aria-pressed')) === 'true') !== open) {
    await button.click()
    if (openedMenu) {
      await expect(button).toBeHidden()
      expect(await checkIfPaneIsOpen(page, testId)).toBe(open)
      return
    }
  }
  await expect(button).toHaveAttribute('aria-pressed', String(open))
  if (openedMenu) await menu.click()
}

export async function openPane(page: Page, testId: string) {
  await setPaneOpen(page, testId, true)
}

export async function closePane(page: Page, testId: string) {
  await setPaneOpen(page, testId, false)
}

export async function openFilePanel(page: Page) {
  await openPane(page, 'files-pane-button')
}

export async function closeFilePanel(page: Page) {
  await closePane(page, 'files-pane-button')
}

export async function openVariablesPane(page: Page) {
  await openPane(page, 'variables-pane-button')
}

export async function openLogsPane(page: Page) {
  await openPane(page, 'logs-pane-button')
}
