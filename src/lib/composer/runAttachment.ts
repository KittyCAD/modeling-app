import { Effect } from 'effect'
import type { AttachmentCommand } from '@src/lib/composer/registry/contract'
export function runAttachment(command: AttachmentCommand) {
  return Effect.runPromise(Effect.flatten(command.operation.prepare({})))
}
