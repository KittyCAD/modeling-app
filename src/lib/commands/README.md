# Command operations

A command can check its input now and make a change later. For example, an
editor tool can show the proposed text before the user decides whether to
apply it. The command keeps the [prepared operation](operation.ts) so it
can apply the edit the user saw.

## Preparing an action for review

`prepare(input)` returns an Effect. Running it can fail, for example if the
input cannot be decoded. On success it returns another Effect that performs
the action. Keep that second Effect until the user confirms. If the input
changes, discard the old action and prepare a new one.

The [operation tests](operation.test.ts) use a number field to show where
each step happens.

```ts
import { Effect, Schema } from 'effect'
import { defineOperation, runOperation } from '@src/lib/commands/operation'

const increment = defineOperation(Schema.NumberFromString, (value) =>
  Effect.succeed(value + 1)
)

const prepared = await Effect.runPromise(increment.prepare('2'))
// The schema has decoded '2' to 2. The increment runs on the next line.
const result = await runOperation(prepared) // 3
```

When a caller needs the result immediately, `increment.invoke('2')` combines
both steps into one Effect. The caller still has to run it. For a registered
command, `runCommand(command, input)` prepares and runs the action directly.
It skips the palette's field checks and review, so the operation must enforce
any requirements that also apply to direct callers.

## Choosing an operation

- Use `defineOperation` when a schema can decode the input. The
  [camera commands](../kcl/registry/cameraCommands.ts) take no arguments
  and finish when the camera movement completes.
- Use `deferOperation` for an existing callback with typed input. A returned
  Error, an exception or a rejected promise fails the action when it runs.
- Implement `prepare` directly when planning needs to capture a target.
  [Editor tools](../editors/README.md#previewing-an-editor-tool) check that
  the document and selection still match before applying a reviewed edit.

## Reviewing a command

The [command bar](commandBar.ts) keeps the prepared action while the user
reviews it. For example, changing the radius of a fillet invalidates the
previous proposal. The command bar cancels pending validation and ignores
any result that arrives for the old radius.

When the user confirms, the command bar runs the reviewed action once.
Closing the form before confirmation discards the action. Closing it after
submission lets the work finish. If the user opens Fillet again, the new
form has its own draft.
