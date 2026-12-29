import {
  defineEngineSceneViewExtension,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import {
  localModelingNavigationService,
  type AttachLocalModelingNavigation,
} from '@src/lib/kcl/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, provide } from 'plankton'
import { Suspense, createElement, lazy } from 'react'

const SpaceMouseSceneController = lazy(async () => {
  const { SpaceMouseSceneController } = await import(
    '@src/lib/spacemouse/SpaceMouseSceneController'
  )
  return { default: SpaceMouseSceneController }
})

const SpaceMouseSceneOverlay = () =>
  createElement(
    Suspense,
    { fallback: null },
    createElement(SpaceMouseSceneController)
  )

const attachLocalNavigation: AttachLocalModelingNavigation = (
  scene,
  canRotate
) => {
  const lifetime = new AbortController()
  import('@src/lib/spacemouse/spaceMouseController')
    .then(({ attachSpaceMouse }) => {
      if (lifetime.signal.aborted) return
      const dispose = attachSpaceMouse(scene, canRotate)
      lifetime.signal.addEventListener('abort', dispose, { once: true })
    })
    .catch(reportRejection)
  return () => lifetime.abort()
}

const spaceMouse = createZdsPlugin({
  id: 'spacemouse',
  title: 'SpaceMouse',
  description: '3Dconnexion SpaceMouse viewport controls.',
  items: [
    provide(localModelingNavigationService, { attach: attachLocalNavigation }),
    contribute(engineSceneViewExtensionsFacet, () =>
      defineEngineSceneViewExtension({
        id: 'spacemouse.controller',
        zone: 'overlay',
        order: 10,
        Component: SpaceMouseSceneOverlay,
      })
    ),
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
