import { controllerModule } from '../controllerModule'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'

// Each module gets its own WASM instance. The only cross-VM values are JSON.
async function context() {
  const vm = (await newQuickJSWASMModuleFromVariant(variant)).newContext()
  vm.runtime.setMemoryLimit(48 * 1024 * 1024)
  let deadline
  vm.runtime.setInterruptHandler(() => Date.now() > deadline)
  return (code) => {
    deadline = Date.now() + 8000
    const result = vm.evalCode(code)
    if (result.error) {
      const error = vm.dump(result.error)
      result.error.dispose()
      throw Error(String(error?.message ?? error).slice(0, 500))
    }
    try {
      const json = vm.getString(result.value)
      if (json.length > 2_000_000) throw Error('Preview data exceeds 2 MB.')
      return JSON.parse(json)
    } finally {
      result.value.dispose()
    }
  }
}
// Compile package-local modules into factories inside each VM. The resolver
// has no fallback to Node, the browser or the project's filesystem.
function compile({ files, entry }) {
  const factories = []
  for (const [name, source] of Object.entries(files)) {
    if (!/^[a-zA-Z][\w-]*\.tsx?$/.test(name)) throw Error('Invalid module name')
    try {
      const transforms = name.endsWith('.tsx')
        ? ['jsx', 'typescript', 'imports']
        : ['typescript', 'imports']
      const code = transform(source, { transforms }).code
      factories.push(
        '[' +
          JSON.stringify('./' + name) +
          ',function(exports,require){\n' +
          code +
          '\n}]'
      )
    } catch (e) {
      throw Error(name + ' · ' + e.message)
    }
  }
  return `function(exports,external){
    const factories=new Map([${factories.join(',')}])
    const modules=new Map()
    function require(id){
      if(typeof id!=='string')throw Error('Invalid module')
      const path=[id,id+'.ts',id+'.tsx'].find(key=>factories.has(key))
      if(!path)return external(id)
      if(!modules.has(path)){
        const result=Object.create(null)
        modules.set(path,result)
        factories.get(path)(result,require)
      }
      return modules.get(path)
    }
    Object.assign(exports,require(${JSON.stringify('./' + entry)}))
  }`
}
function literal(value) {
  return 'JSON.parse(' + JSON.stringify(JSON.stringify(value)) + ')'
}
const fail = (e) =>
  self.postMessage({ failure: String(e.message).slice(0, 500) })
self.onmessage = async ({ data: files }) => {
  try {
    const [logic, view] = await Promise.all([context(), context()])
    const { names, state } = logic(`
      const exports = Object.create(null)
      ;(${compile(files.controller)})(exports,id=>{
        throw Error('Unknown controller module: '+id)
      })
      const names=Object.keys(exports).filter(k=>k!=='state' && typeof exports[k]==='function')
      function dispatch([name,args]){
        if(!names.includes(name)||!Array.isArray(args)) throw Error('Unknown action')
        if(exports[name](...args)?.then) throw Error('Use synchronous actions')
        return JSON.stringify(exports.state())
      }
      JSON.stringify({names,state:exports.state()})
    `)
    if (!Array.isArray(names) || !names.every((n) => typeof n === 'string'))
      throw Error('Invalid controller exports')
    const initial = view(`
      globalThis.setTimeout=()=>0
      globalThis.clearTimeout=()=>{}
      ${GUEST}
      guest.load(${compile(files.view)},${literal(names)},${literal(controllerModule(files.controller.entry))})
      guest.render(${literal({ state })})
    `)
    self.postMessage({
      tree: initial.tree,
      names,
      fields: Object.keys(state ?? {}),
    })
    self.onmessage = ({ data: event }) => {
      try {
        let { tree, request } = view('guest.render(' + literal({ event }) + ')')
        if (request) {
          if (
            !Array.isArray(request) ||
            !names.includes(request[0]) ||
            JSON.stringify(request).length > 4096
          )
            throw Error('Invalid action')
          let update
          try {
            update = { state: logic('dispatch(' + literal(request) + ')') }
          } catch (e) {
            update = { error: e.message }
          }
          tree = view('guest.render(' + literal(update) + ')').tree
        }
        self.postMessage({ tree, action: request?.[0] })
      } catch (e) {
        fail(e)
      }
    }
  } catch (e) {
    fail(e)
  }
}
