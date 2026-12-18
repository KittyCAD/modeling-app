import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const paneLabels = {
  code: 'Code',
  bodies: 'Bodies',
  files: 'Project Files',
  'feature-tree': 'Feature Tree',
  variables: 'Variables',
  logs: 'Logs',
  debug: 'Debug',
  ttc: 'Zookeeper',
  'named-views': 'Named Views',
}
export type PaneId = keyof typeof paneLabels

export function paneButton(page: Page, id: PaneId) {
  return page.getByRole('button', {
    name: new RegExp(`^(Expand|Collapse) ${paneLabels[id]}$`),
  })
}

export function paneRegion(page: Page, id: PaneId) {
  return page
    .getByRole('region', { name: paneLabels[id], exact: true })
    .filter({ has: paneButton(page, id) })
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
