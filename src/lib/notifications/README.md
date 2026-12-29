# Send a notification from an extension or plugin

Use [`notificationsService`](registry/contract.ts) when a user needs to know
the outcome of an operation. By default, the service displays a toast and
records the result when history is available. Activity can be closed when
the operation finishes.

## Write for someone reading later

Name the operation and the affected file or project. If the user can fix a
problem, give the next step. For example, “Couldn’t write bracket.step.
Choose a folder you can write to and try again.”

A message can outlive the screen where it appeared. Leave out credentials,
private links, and raw server responses. Keep diagnostics in the logs.
Use inline feedback for a field the user is still editing.

## Publish from a command

An extension or plugin with a Plankton Factory can observe the service.
Resolve it when the command runs so a replacement provider takes effect.

```ts
import { factory } from 'plankton'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { observeService } from '@src/registry/inputs'

export const importFeedback = factory({
  dependencies: { notifications: observeService(notificationsService) },
  create: ({ notifications }) => ({
    exports: {
      imported(name: string) {
        notifications.required().success(`Imported "${name}".`)
      },
    },
  }),
})
```

Use `info` for a change the user should know about, `success` for a completed
task, and `error` for a failure. If the caller already has a Registry, use
`registry.required(notificationsService)`. Pass the methods the operation needs
into its implementation. The [project import command](../homeProjects/importProjectCommand.ts)
uses just `loading`.

## Notify a user working in another window

Opt in separately with `push.desktop` for Electron and `push.browser` for
desktop browsers. The presenter uses only the current platform's option.
If the result is already visible in the app, add `toast: false` to `info`,
`success`, or `error` to skip the toast and keep the Activity entry.

```ts
notifications.required().success('Project imported.', {
  push: { desktop: true, browser: true },
})
```

System notifications appear when the originating window or tab is in the
background. Clicking one returns to that window or tab. For a different
preview, pass `{ title, body }` instead of `true` for either platform. Only the
original message enters Activity. The preview may appear on the lock screen.

On the web, open Activity's three-dot menu and select **Enable browser
notifications** to grant permission. Change it later in the browser's site
settings. Keep the tab open to receive alerts. Publishing a result never
prompts for permission.

## Report progress

Keep the handle returned by `loading` for the lifetime of one operation.
Use `update` to change the message. Finish with `success` or `error`, or call
`dismiss` if the user cancels.

```ts
const progress = notifications.loading('Importing Bracket.zip...')
try {
  const files = await readArchive()
  progress.update('Creating the Bracket project...')
  await createProject(files)
  progress.success('Imported Bracket.zip.')
} catch (error) {
  progress.error('Could not import Bracket.zip. Check the archive and try again.')
  throw error
}
```

Only the first completion enters history. Progress and cancellation stay out
of the feed. A handle stops accepting updates when its history is replaced,
including when the user switches accounts or environments.

## Where messages go

The [publisher](notifications.ts) records outcomes in history. The
[presenter](notificationPresenter.ts) handles [toasts](toastPresenter.ts)
and system notifications. Existing callers that still use the toast library
reach history through [a separate observer](LegacyToastCapture.tsx).
Use one publishing path per operation.

[Activity](../activity/registry/index.ts) displays the same history in an Area
and a tray. The last 100 entries are stored locally per signed-in user,
environment, and API origin. Signed-out history stays in memory. Users can
mark entries as read or clear them from either view.
