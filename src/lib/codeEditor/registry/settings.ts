import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'

function editorPreference(tomlKey: string, description: string) {
  const binding = { sectionKey: 'text_editor', tomlKey }
  return defineBooleanExtensionSetting({
    defaultValue: true,
    feedback: false,
    description,
    hideOnLevel: 'project',
    commandConfig: { inputType: 'boolean' },
    userToml: binding,
    // Older projects can carry these values even though the UI is user-only.
    projectToml: binding,
  })
}

export const editorPreferences = {
  textWrapping: editorPreference(
    'text_wrapping',
    'Whether to wrap text in the editor or overflow with scroll.'
  ),
  blinkingCursor: editorPreference(
    'blinking_cursor',
    'Whether to make the cursor blink in the editor.'
  ),
}
