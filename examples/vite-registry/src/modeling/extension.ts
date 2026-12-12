import { effect, computed } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import { contribute, factory } from '../core/architecture.ts'
import type { Editor } from '../editors/contract.ts'
import type { FileResource } from '../file-system/contract.ts'
import type { AreaBinding } from '../layout/contract.ts'
import { layoutIcon } from '../layout/icons.ts'
import { menuButton } from '../layout/menu.ts'
import { workspace } from '../workspace/contract.ts'
import type { createModelViewport, SelectionMode } from './viewport.ts'
import type { createSettings } from '../settings/settings.ts'
import { downloadFile } from '../ui/download.ts'
import { modelExports } from './export-formats.ts'
import type { ModelExport } from './export-formats.ts'
import { cameraDefinitions, readCameraSettings } from './camera-settings.ts'
import './style.css'

export function matchesKcl(binding: AreaBinding) {
  return binding.scope === 'file' && binding.resource.name.toLowerCase().endsWith('.kcl')
}

export function createModelingExtension(auth: AuthService, openEditor: (file: FileResource) => Promise<Editor>, settings: ReturnType<typeof createSettings>) {
  const camera = computed(() => readCameraSettings(settings))
  return factory({
    create: () => ({
      exports: undefined,
      items: [contribute(workspace.areaTypes, {
        id: 'kcl-modeling', label: 'KCL modeling', scope: 'file', matches: matchesKcl, icon: layoutIcon('area'),
        mount(host, { binding }) {
          if (binding.scope !== 'file') return
          const file = binding.resource
          const region = document.createElement('section')
          region.className = 'modeling-area'
          const toolbar = document.createElement('div')
          toolbar.className = 'modeling-toolbar'
          const run = menuButton('Run KCL', () => { void generate() })
          const fit = menuButton('Fit view', () => viewport?.fit())
          fit.disabled = true
          const status = document.createElement('p')
          status.className = 'modeling-status'
          status.setAttribute('role', 'status')
          const drawing = document.createElement('div')
          drawing.className = 'modeling-drawing'
          const selection = document.createElement('small')
          selection.className = 'modeling-selection'
          selection.setAttribute('aria-live', 'polite')
          const pick = document.createElement('select')
          pick.className = 'modeling-pick'
          pick.setAttribute('aria-label', 'Select geometry')
          const faceOption = new Option('Faces', 'face')
          const edgeOption = new Option('Edges', 'edge')
          const bodyOption = new Option('Bodies', 'body')
          pick.append(faceOption, edgeOption, bodyOption)
          pick.disabled = true
          pick.addEventListener('change', () => viewport?.setSelectionMode(pick.value as SelectionMode))
          const format = document.createElement('select')
          format.className = 'modeling-pick'
          format.setAttribute('aria-label', 'Export format')
          for (const [value, { label }] of Object.entries(modelExports)) format.add(new Option(label, value))
          const exportButton = menuButton('Export model', () => { void generate(format.value as ModelExport) })
          toolbar.append(run, fit, pick, format, exportButton)
          region.append(toolbar, drawing, status, selection)
          host.append(region)

          let viewport: ReturnType<typeof createModelViewport> | undefined
          let active: AbortController | undefined
          let signedIn = false
          function updateButtons() {
            run.disabled = exportButton.disabled = !signedIn || !!active
          }

          const stop = effect(() => {
            const state = auth.state.value
            signedIn = state.status === 'signed-in' && state.identity.provider === 'zoo'
            if (!signedIn) {
              active?.abort()
              active = undefined
              viewport?.dispose()
              viewport = undefined
              fit.disabled = true
              pick.disabled = true
              selection.textContent = ''
            }
            status.textContent = signedIn ? 'Run KCL to generate the model.' : 'Sign in with Zoo to run KCL.'
            updateButtons()
          })

          const stopCamera = effect(() => {
            const value = camera.value
            viewport?.updateCamera(value)
          })

          async function generate(download?: ModelExport) {
            if (!signedIn || active) return
            const controller = new AbortController()
            active = controller
            updateButtons()
            status.textContent = 'Preparing KCL…'
            try {
              const [editor, { exportKcl, modelingError }] = await Promise.all([openEditor(file), import('./execute.ts')])
              controller.signal.throwIfAborted()
              const signal = AbortSignal.any([controller.signal, editor.signal])
              status.textContent = download ? `Exporting ${modelExports[download].label}…` : 'Generating geometry…'
              const output = await exportKcl(auth, file, editor.contents.peek(), signal, download ?? 'glb').catch((error) => {
                throw new Error(modelingError(error))
              })
              signal.throwIfAborted()
              if (download) {
                downloadFile(output.name, new Blob([output.bytes], { type: modelExports[download].mimeType }))
                status.textContent = `Downloaded ${output.name}`
                return
              }
              const { createModelViewport } = await import('./viewport.ts')
              signal.throwIfAborted()
              viewport ??= createModelViewport(drawing, camera.peek(), (message) => { selection.textContent = message })
              const available = await viewport.load(output.bytes, signal)
              signal.throwIfAborted()
              if (!available) return
              edgeOption.disabled = !available.edge
              bodyOption.disabled = !available.body
              if (pick.selectedOptions[0]?.disabled) pick.value = 'face'
              viewport.setSelectionMode(pick.value as SelectionMode)
              pick.disabled = false
              fit.disabled = false
              status.textContent = 'Click geometry to select. Scroll to zoom.'
            } catch (error) {
              if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
            } finally {
              if (active === controller) active = undefined
              updateButtons()
            }
          }

          return () => {
            stop()
            stopCamera()
            active?.abort()
            viewport?.dispose()
          }
        },
      }), ...cameraDefinitions.map((definition) => contribute(workspace.settings, definition))],
    }),
  })
}
