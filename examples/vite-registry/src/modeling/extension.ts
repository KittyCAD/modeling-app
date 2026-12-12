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
import { createPreviewCache } from './preview-cache.ts'
import type { ModelPreview } from './preview-cache.ts'
import './style.css'

export function matchesKcl(binding: AreaBinding) {
  return binding.scope === 'file' && binding.resource.name.toLowerCase().endsWith('.kcl')
}

export function createModelingExtension(auth: AuthService, openEditor: (file: FileResource) => Promise<Editor>, settings: ReturnType<typeof createSettings>) {
  const camera = computed(() => readCameraSettings(settings))
  return factory({
    create() {
      const previews = createPreviewCache()
      const account = computed(() => {
        const state = auth.state.value
        return state.status === 'signed-in' && state.identity.provider === 'zoo' ? state.identity.id : undefined
      })
      const clearOnAccountChange = effect(() => {
        account.value
        previews.clear()
      })
      return {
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
            const stale = document.createElement('p')
            stale.className = 'modeling-status'
            stale.setAttribute('role', 'status')
            stale.textContent = 'This model is from an earlier edit. Run KCL to update it.'
            stale.hidden = true
            toolbar.append(run, fit, pick, format, exportButton)
            const feedback = document.createElement('div')
            feedback.append(status, stale, selection)
            region.append(toolbar, drawing, feedback)
            host.append(region)

            let viewport: ReturnType<typeof createModelViewport> | undefined
            let active: AbortController | undefined
            let signedIn = false
            let stopRevision: (() => void) | undefined
            function updateButtons() {
              run.disabled = exportButton.disabled = !signedIn || !!active
            }

            const stop = effect(() => {
              signedIn = account.value !== undefined
              active?.abort()
              active = undefined
              stopRevision?.()
              stopRevision = undefined
              stale.hidden = true
              viewport?.dispose()
              viewport = undefined
              fit.disabled = true
              pick.disabled = true
              selection.textContent = ''
              status.textContent = signedIn ? 'Run KCL to generate the model.' : 'Sign in with Zoo to run KCL.'
              updateButtons()
            })

            const stopCamera = effect(() => {
              const value = camera.value
              viewport?.updateCamera(value)
            })

            async function show(preview: ModelPreview, editor: Editor, signal: AbortSignal) {
              const { createModelViewport } = await import('./viewport.ts')
              signal.throwIfAborted()
              viewport ??= createModelViewport(drawing, camera.peek(), (message) => { selection.textContent = message })
              const available = await viewport.load(preview.bytes, signal)
              signal.throwIfAborted()
              if (!available) return
              edgeOption.disabled = !available.edge
              bodyOption.disabled = !available.body
              if (pick.selectedOptions[0]?.disabled) pick.value = 'face'
              viewport.setSelectionMode(pick.value as SelectionMode)
              pick.disabled = false
              fit.disabled = false
              stopRevision?.()
              stopRevision = effect(() => { stale.hidden = editor.contents.value === preview.source })
              status.textContent = 'Click geometry to select. Scroll to zoom.'
            }

            async function runTask(
              waiting: string, action: (editor: Editor, signal: AbortSignal) => Promise<void>,
            ) {
              if (!signedIn || active) return
              const controller = new AbortController()
              active = controller
              updateButtons()
              status.textContent = waiting
              try {
                const editor = await openEditor(file)
                const signal = AbortSignal.any([controller.signal, editor.signal])
                signal.throwIfAborted()
                await action(editor, signal)
              } catch (error) {
                if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : String(error)
              } finally {
                if (active === controller) active = undefined
                updateButtons()
              }
            }

            function generate(download?: ModelExport) {
              return runTask('Preparing KCL…', async (editor, signal) => {
                const { exportKcl, modelingError } = await import('./execute.ts')
                signal.throwIfAborted()
                const source = editor.contents.peek()
                status.textContent = download ? `Exporting ${modelExports[download].label}…` : 'Generating geometry…'
                const output = await exportKcl(auth, file, source, signal, download ?? 'glb').catch((error) => {
                  throw new Error(modelingError(error))
                })
                signal.throwIfAborted()
                if (download) {
                  downloadFile(output.name, new Blob([output.bytes], { type: modelExports[download].mimeType }))
                  status.textContent = `Downloaded ${output.name}`
                  return
                }
                const preview = { bytes: output.bytes, source }
                await show(preview, editor, signal)
                signal.throwIfAborted()
                previews.set(file, preview)
              })
            }

            const cached = signedIn ? previews.get(file) : undefined
            if (cached) void runTask('Restoring model…', (editor, signal) => show(cached, editor, signal))

            return () => {
              stop()
              stopCamera()
              stopRevision?.()
              active?.abort()
              viewport?.dispose()
            }
          },
        }), ...cameraDefinitions.map((definition) => contribute(workspace.settings, definition))],
        dispose() { clearOnAccountChange(); previews.clear() },
      }
    },
  })
}
