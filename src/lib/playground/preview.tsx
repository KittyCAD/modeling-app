import { createRoot } from 'react-dom/client'
import Playground from '@src/lib/playground/Playground'
import * as demo from '@src/lib/playground/scene'
import { installFrame } from '@src/lib/playground/standalone/frame'

const root = document.getElementById('root')
if (root) {
  if (
    window.parent !== window &&
    document.querySelector('meta[name="world-frame"]')
  )
    installFrame(root)
  else
    createRoot(root).render(
      <Playground
        loadDemo={() => Promise.resolve(demo)}
        studio={!!window.electron?.playgroundCodex}
      />
    )
}
