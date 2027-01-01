import { deferOperation } from '@src/lib/commands/operation'
import { contribute } from 'plankton'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import {
  composerAttachmentsFacet,
  type AttachmentCommand,
} from '@src/lib/composer/registry/contract'

function captureCommand(
  tool: 'select' | 'draw',
  displayName: string,
  description: string
): AttachmentCommand {
  const id = 'capture.' + tool
  return {
    id,
    name: id,
    displayName,
    description,
    groupId: 'Capture',
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    operation: deferOperation(async () => {
      const { capture } = await import('@src/lib/capture/Capture')
      return capture(tool)
    }),
  }
}

export default [
  captureCommand(
    'select',
    'Capture screenshot',
    'Select a Workspace Area, drag a region, or capture the whole app.'
  ),
  captureCommand(
    'draw',
    'Draw on screenshot',
    'Annotate an app screenshot before attaching it.'
  ),
].map((command) =>
  contribute(composerAttachmentsFacet, () => ({ id: command.id, command }))
)
