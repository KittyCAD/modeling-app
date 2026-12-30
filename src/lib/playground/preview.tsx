import { createRoot } from 'react-dom/client'
import Playground from '@src/lib/playground/Playground'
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
      <Playground studio={!!window.electron?.playgroundCodex} />
    )
}
