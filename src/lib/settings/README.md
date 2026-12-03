# Settings

The [settings extension](registry/index.ts) owns the settings actor, the current setting values, and their persistence. It provides two services backed by the same actor: `settingsService` for reading and changing settings, and [`projectSettingsService`](registry/contract.ts) for preparing and applying settings when changing projects.

## Why no `projectSession` dependency?

You might wonder why the `projectSettingsService` doesn't take in the `projectSession` extension as a dependency, since it owns project selection and the lifetime of each session. The settings service really just provides a method of preparing the settings and applying them to the project session via a narrow `ProjectSettingsTarget` interface, so it makes things even more decoupled than they would be if we were to pass in a concrete project session.
