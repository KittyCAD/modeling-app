import { runCommand } from '@src/lib/commands/operation'
import { provide, Registry, slot } from 'plankton'
import { expect, it, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import { saveViewportScreenshot } from '@src/lib/viewportScreenshot/saveViewportScreenshot'

vi.mock('@src/lib/viewportScreenshot/saveViewportScreenshot', () => ({
  saveViewportScreenshot: vi.fn(),
}))
import {
  commandsFacet,
  FILE_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import viewportScreenshot from '@src/lib/viewportScreenshot/registry'

it('contributes the capture screenshot command', async () => {
  await using registry = new Registry()
  await registry.configure([viewportScreenshot])
  const command = registry
    .get(commandsFacet)
    .find((candidate) => candidate.id === 'zds.engineScene.captureScreenshot')

  expect(command).toMatchObject({
    displayName: 'Capture screenshot',
    description:
      'Save a snapshot of the current modeling viewport as a PNG image.',
    icon: 'camera',
    needsReview: false,
    scopes: FILE_COMMAND_SCOPES,
    operation: expect.objectContaining({ prepare: expect.any(Function) }),
  })
  expect(command?.hideFromSearch).not.toBe(true)
})

it('uses the current viewport even when the palette retained the command', async () => {
  await using registry = new Registry()
  const viewport = slot([])
  await registry.configure([
    viewportScreenshot,
    viewport,
    provide(fileOperationsService, testFileOperations),
  ])
  const command = registry
    .get(commandsFacet)
    .find((item) => item.id === 'zds.engineScene.captureScreenshot')
  for (const frame of ['first', 'replacement']) {
    await registry.replace(viewport, [
      provide(viewportScreenshotService, { capture: () => frame }),
    ])
    if (!command) throw new Error('Missing screenshot command')
    await runCommand(command)
    expect(vi.mocked(saveViewportScreenshot).mock.lastCall?.[1].capture()).toBe(
      frame
    )
  }
})
