import { localModelingNavigationService } from '@src/lib/kcl/registry/contract'
import { SpaceMouseController } from '@src/lib/spacemouse/spaceMouseController'
import { reportRejection } from '@src/lib/trap'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { provide } from 'plankton'

const spaceMouse = createZdsPlugin({
  id: 'spacemouse',
  title: 'SpaceMouse',
  description: '3Dconnexion SpaceMouse viewport controls.',
  items: [
    provide(localModelingNavigationService, {
      attach(scene) {
        const controller = new SpaceMouseController(scene.camControls, {
          getBounds: () => scene.localRenderer?.getFitBounds(),
          getSelectionBounds: () => scene.localRenderer?.getSelectionBounds(),
        })
        controller.autoConnect().catch(reportRejection)
        return () => controller.dispose()
      },
    }),
  ],
  defaultSetting: 'off',
  requiresDesktopActivation: true,
  activationSetting: {
    category: 'modeling',
    settingName: 'spaceMouse',
    title: 'SpaceMouse',
    description:
      'Navigate with a 3Dconnexion SpaceMouse. Requires Use Local Renderer.',
    commandConfig: { inputType: 'boolean' },
    hideOnLevel: 'project',
    // Keep the saved preference when moving the toggle out of Plugins.
    userToml: { sectionKey: 'plugins', tomlKey: 'spacemouse' },
  },
})

export default spaceMouse
