# Settings

Domains contribute definitions through the [settings facet](registry/contract.ts).
The category and field name identify a setting. Each definition constructs a
fresh Setting and describes the TOML keys it owns. See [editor preferences](../codeEditor/registry/settings.ts)
and [Autosave](../save/autosave/registry/settings.ts).

[SettingsValues](values.ts) owns the current signals, previews and serialized
writes. Each write captures its project and accepted values before waiting.
The [store](store.ts) orders loads, edits and project switches. The
[extension](registry/index.ts) owns its lifetime and contributes commands for
installed definitions. A domain can observe a field through
`settings.current.value.modeling.defaultUnit.currentSignal.value` and change
an override with `settings.edit('modeling.defaultUnit', 'project', 'cm')`.
Passing `undefined` clears the override. Use `settings.store.whenIdle(signal)`
when a subsequent read depends on pending writes.

Studio reads and writes TOML without initializing WASM. Saving replaces owned
keys and retains unrelated CLI fields and inactive plugin data. Removing a
project override restores inheritance. An explicit project value equal to
the user preference stays pinned when that preference changes.

## Why no `projectSession` dependency?

You might wonder why the `projectSettingsService` doesn't take in the `projectSession` extension as a dependency, since it owns project selection and the lifetime of each session. The settings service really just provides a method of preparing the settings and applying them to the project session via a narrow `ProjectSettingsTarget` interface, so it makes things even more decoupled than they would be if we were to pass in a concrete project session.

## Reading and saving project settings

Project settings preparation waits for pending saves before reading. If the
store revision changes during the read, preparation reads again. Applying a
prepared result refuses to overwrite a newer edit to that same project's settings;
the caller must prepare again. User-setting changes are kept when applying the
project settings.

Closing a project session prevents another project settings write from being
submitted. A filesystem write already submitted may still finish against its
captured project path.

## Sidebar and plugin settings

The sidebar and search use the same [visible pages](components/usePreferences.ts).
A shared preference has one editor. Changing its scope switches between the
user and project values without writing either value. Existing links with
`settings=user` or `settings=project` choose the initial editing scope.

Bundled plugins appear in Core plugins even when disabled by default. Set
`origin: 'local'` on a local registration to place it in Community plugins.
Declare `settingsCategories` on [createZdsPlugin](registry/createZdsPlugin.ts)
to associate categories with the plugin. Choose a category the plugin owns
exclusively. For example, Save contributes Autosave to App so it remains accessible
when Code editor is off. Keep any definitions needed while the
plugin is disabled outside its toggleable items. The [code editor](../codeEditor/registry/index.ts)
uses this pattern. Plugin-only fields can be contributed inside the items.
Only active plugins with visible editors get pages. A failed activation keeps
its saved toggle and retry notice on the management page.
