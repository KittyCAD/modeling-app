/** The view can name the same generated hook after its own controller file. */
export function controllerModule(entry: string) {
  return './' + entry.replace(/\.tsx?$/, '') + '.generated'
}
