import { createRoot } from 'react-dom/client'
import '@src/index.css'
import { launchApp } from '@src/launchApp'

const container = document.getElementById('root')
if (!container) {
  console.error('Unable to mount Design Studio: root element is missing.')
} else {
  launchApp(createRoot(container))
}
