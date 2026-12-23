import { Facet, contract } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { EditorAreaHost } from '@src/lib/editors/registry/contract'
import type { EditorMatchContext } from '@src/lib/editors/matching'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { CameraShortcutHints } from '@src/lib/cameraViewCommands'
import type { AttachCameraViewport } from '@src/lib/kcl/modeling/cameraCommands'
import type { KclSession } from '@src/lib/kcl/modeling/session'

export interface ViewerContext {
  settings: SettingsRegistryService
  session: Pick<KclSession, 'resource' | 'state' | 'reconnect'> &
    Partial<Pick<KclSession, 'stagedScene'>>
  attachScene: (element: HTMLElement, lifetime?: AbortSignal) => () => void
  attachCameraViewport: AttachCameraViewport
  cameraShortcuts: ReadonlySignal<CameraShortcutHints>
  error?: ReadonlySignal<Error | undefined>
}

/** A source owns one scene per bound surface. Release its resources through host.onDispose. */
export interface SceneSource {
  id: string
  matches(input: EditorMatchContext): boolean
  open(host: EditorAreaHost): ViewerContext | Error
}
export const { sceneSourcesFacet } = contract({
  sceneSourcesFacet: new Facet(
    'viewer.sources',
    (sources: readonly SceneSource[]) => sources
  ),
})
