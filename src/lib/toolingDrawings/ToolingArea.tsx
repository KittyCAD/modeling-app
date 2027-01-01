import { useSignals } from '@preact/signals-react/runtime'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'
import { useApp } from '@src/lib/boot'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { Review } from '@src/lib/toolingDrawings/Review'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

export default function ToolingArea() {
  useSignals()
  const { auth, registry } = useApp()
  const theme = useResolvedTheme()
  const loggedIn = auth.useAuthState().matches('loggedIn')
  const wasm = registry.get(wasmPromiseFacet)
  const settings = registry.optional(kclExecutionSettingsService)?.configuration
    .value
  if (!loggedIn) return <p>Sign in to Studio to open the drawing.</p>
  if (!wasm || !settings) return <p>Studio could not load its KCL runtime.</p>
  return <Review wasm={wasm} settings={settings} theme={theme} />
}
