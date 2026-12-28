import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
export const autosavePreferences = {
  autosave: defineBooleanExtensionSetting({
    defaultValue: true,
    title: 'Autosave',
    commandConfig: { inputType: 'boolean' },
    description:
      'Automatically save named editor buffers after 1.5 seconds without changes. Always enabled for cloud projects.',
    hideOnLevel: 'project',
    userToml: { sectionKey: 'text_editor', tomlKey: 'autosave' },
  }),
}
