import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import { FeatureTreePaneContents } from '@src/lib/featureTree/FeatureTreePane'
import {
  FeatureTreeEditorView,
  type ModelingFeatureTreeSurface,
} from '@src/lib/featureTree/editorView'
import {
  SceneBrowser,
  type SceneBrowserControls,
} from '@src/lib/sceneBrowser/SceneBrowser'

export function SceneBrowserPort({
  controls,
  surface,
  shortcut,
}: {
  controls: SceneBrowserControls
  surface?: ReadonlySignal<ModelingFeatureTreeSurface | undefined>
  shortcut?: string
}) {
  useSignals()
  const featureTree = surface?.value
  const Tree = featureTree?.tree.value

  return (
    <SceneBrowser controls={controls} shortcut={shortcut}>
      {featureTree && Tree && (
        <Tree execution={featureTree.execution} browser />
      )}
      {surface && !Tree && <FeatureTreeEditorView context={{ surface }} />}
      {!surface && <FeatureTreePaneContents browser />}
    </SceneBrowser>
  )
}
