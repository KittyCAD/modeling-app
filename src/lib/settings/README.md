# Settings

The [settings extension](registry/index.ts) owns the settings actor, the current setting values, and their persistence. It provides two services backed by the same actor: `settingsService` for reading and changing settings, and [`projectSettingsService`](registry/contract.ts) for preparing and applying settings when changing projects.

## Project-session ownership

The project-session service owns project selection and the lifetime of each session. The settings extension owns reading, applying, and saving that project's settings. A caller coordinates them in this order:

1. Call `projectSettingsService.prepare` with the project's directory and write permissions, plus a signal for cancelling the load. This reads settings without replacing those used by the current project.
2. Open the project session after preparation succeeds.
3. Call `applyToSession(session.signal)` on the prepared settings. This applies the settings and associates project writes and cleanup with that session's lifetime.

Keeping preparation separate from application means a failed or cancelled load can leave the current project's settings in place. Once applied, the captured directory and session signal keep later writes tied to the intended project. Closing that session clears its project settings, provided another session has not replaced them.

The settings extension therefore accepts a [`ProjectSettingsTarget`](project.ts) and an `AbortSignal` instead of depending on a project-session service or looking up whichever project is currently selected. It needs a directory, write permissions, and a lifetime; it does not need to choose or open the project. This also lets either project implementation supply those inputs.

The [legacy project-session extension](../../registry/extensions/projectSession/index.ts) already depends on settings, so adding the reverse dependency would create a cycle. The [new project-session extension](../projectSession/registry/index.ts) does not impose that cycle. Keeping coordination in the caller is still useful there: it makes the order of loading settings and selecting the project explicit.

The two settings services expose different responsibilities without duplicating state. Consumers that read or edit settings use `settingsService`. The caller responsible for changing projects uses `projectSettingsService` to prepare values and associate them with the new session.
