import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

const areaIds = {
  code: 'editors.code',
  bodies: 'kcl.bodies',
  files: 'files',
  libraries: 'home.libraries',
  'feature-tree': 'kcl.feature-tree',
  variables: 'kcl.variables',
  logs: 'kcl.logs',
  debug: 'kcl.debug',
  ttc: 'ttc',
  'recent-chats': 'zookeeper.recent',
  'named-views': 'kcl.named-views',
}
export type PaneId = keyof typeof areaIds

// Default presets have one placement per type. Keep strict matching so a test
// with duplicate Areas must choose its placement explicitly.
export function paneButton(page: Page, id: PaneId) {
  return page.getByTestId(
    id === 'code' ? 'code-pane-button' : `area-toggle-${areaIds[id]}`
  )
}

export function paneRegion(page: Page, id: PaneId) {
  return page.getByTestId(`area-${areaIds[id]}`)
}

export async function checkIfPaneIsOpen(page: Page, id: PaneId) {
  const button = paneButton(page, id)
  await expect(button).toBeVisible()
  return (await button.getAttribute('aria-expanded')) === 'true'
}

async function setPaneOpen(page: Page, id: PaneId, open: boolean) {
  const button = paneButton(page, id)
  if ((await checkIfPaneIsOpen(page, id)) !== open) {
    await button.click()
  }
  await expect(button).toHaveAttribute('aria-expanded', String(open))
}

export function openPane(page: Page, id: PaneId) {
  return setPaneOpen(page, id, true)
}

export function closePane(page: Page, id: PaneId) {
  return setPaneOpen(page, id, false)
}

export async function openFilePanel(page: Page) {
  await openPane(page, 'files')
}

export async function closeFilePanel(page: Page) {
  await closePane(page, 'files')
}

export async function openVariablesPane(page: Page) {
  await openPane(page, 'variables')
}

export async function openLogsPane(page: Page) {
  await openPane(page, 'logs')
}

export async function expandChats(page: Page) {
  await openPane(page, 'recent-chats')
  return paneRegion(page, 'recent-chats')
}

export async function chatProjectTabAction(row: Locator) {
  await row.click({ button: 'right' })
  return row
    .page()
    .getByRole('dialog')
    .getByRole('button', { name: 'Open project in new design tab' })
}
