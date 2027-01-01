import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import { project, type ViewSpec } from '@src/lib/kcl/drawings/mesh/project'

let model: Model
self.onmessage = ({
  data,
}: MessageEvent<{ model?: Model; spec?: ViewSpec; key: string }>) => {
  if (data.model) model = data.model
  if (!data.spec) return
  try {
    const drawing = project(model, data.spec)
    self.postMessage({ key: data.key, drawing })
  } catch (error) {
    self.postMessage({ key: data.key, error: String(error) })
  }
}
