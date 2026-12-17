import variant from '@jitl/quickjs-singlefile-browser-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'
import type { PageScriptInput } from '@src/lib/javascriptPages/script'

self.onmessage = async ({ data }: MessageEvent<PageScriptInput>) => {
  try {
    const quickJS = await newQuickJSWASMModuleFromVariant(variant)
    const vm = quickJS.newContext()
    try {
      vm.runtime.setMemoryLimit(16 * 1024 * 1024)
      vm.runtime.setMaxStackSize(512 * 1024)
      vm.runtime.setInterruptHandler(
        shouldInterruptAfterDeadline(Date.now() + 750)
      )
      vm.runtime.setModuleLoader(
        (name) =>
          data.modules.get(name) ?? {
            error: new Error('Module not found in this project: ' + name),
          }
      )
      // Only project JS source enters this VM. Its page API produces data for the host renderer.
      const script = `
        import render from ${JSON.stringify(data.entry)}
        const blocks = []
        const output = {blocks}
        const page = {
          title(value) { output.title = value },
          assembly(path) { output.assembly = path },
          heading(value) { blocks.push({heading:value}) },
          text(value) { blocks.push({text:value}) },
          scene(value) { blocks.push({scene:value}) }
        }
        if (typeof render !== 'function') throw new Error('Export a default function that accepts page.')
        const result = render(page)
        if (result && typeof result.then === 'function') throw new Error('Page rendering must be synchronous.')
        export default JSON.stringify(output)
      `
      const result = vm.evalCode(script, 'zds:page', { type: 'module' })
      if (result.error) {
        const details = result.error.consume((error) => vm.dump(error))
        self.postMessage({
          error:
            typeof details?.message === 'string'
              ? details.message
              : String(details),
        })
        return
      }
      const json = result.value.consume((module) =>
        vm.getProp(module, 'default').consume((value) => vm.getString(value))
      )
      self.postMessage(
        json.length > 512 * 1024
          ? { error: 'JavaScript page output exceeds 512 KiB.' }
          : { json }
      )
    } finally {
      vm.dispose()
    }
  } catch (cause) {
    self.postMessage({
      error: cause instanceof Error ? cause.message : String(cause),
    })
  }
}
