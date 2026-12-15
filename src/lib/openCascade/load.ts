import init from 'replicad-opencascadejs'
import asset from 'replicad-opencascadejs/wasm?url'

export function loadOpenCascade() {
  return init({ locateFile: () => asset })
}
