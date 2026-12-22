import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'

export const composerSettings = {
  composer: {
    onDeviceDictation: defineBooleanExtensionSetting({
      defaultValue: false,
      title: 'Use on-device English dictation',
      description:
        'Transcribe speech locally. The first use downloads a 39 MB English model. Turn off to use browser recognition when available.',
      commandConfig: { inputType: 'boolean' },
      hideOnLevel: 'project',
      userToml: { sectionKey: 'composer', tomlKey: 'on_device_dictation' },
    }),
  },
}
