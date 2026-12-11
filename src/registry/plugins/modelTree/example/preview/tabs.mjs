const project = 'Water conditioning skid (IFC objects)'
const filename = '/' + project + '/utility-skid.kcl'
if (location.pathname === '/local/' + encodeURIComponent('/' + project)) {
  let initializing = false
  const timer = setInterval(async () => {
    if (initializing || !window.app) return
    initializing = true
    try {
      const { editorsService } = await import(
        '/src/lib/editors/registry/contract.ts'
      )
      const editors = window.app.registry.optional(editorsService)
      const open = editors?.views
        .peek()
        .filter((view) => view.editor.src.peek() === filename)
      if (!open?.length) return
      const available = editors.viewState(open[0]).peek().available
      if (!available.some((mode) => mode.id === 'kcl.model-tree')) return
      const mode = (view) => editors.viewState(view).peek().selected?.id
      const scene =
        open.find((view) => mode(view) === 'kcl.modeling') ?? open[0]
      if (editors.setView(scene.id, 'kcl.modeling') instanceof Error) return
      const tree =
        open.find(
          (view) => view !== scene && mode(view) === 'kcl.model-tree'
        ) ?? editors.createView(scene.editor, 'kcl.model-tree')
      if (tree instanceof Error) return
      clearInterval(timer)
      requestAnimationFrame(() => editors.revealView(tree.id))
    } finally {
      initializing = false
    }
  }, 400)
}
