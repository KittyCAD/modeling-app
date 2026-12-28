import type {
  AssemblyGraph,
  AssemblyModule,
} from '@src/lib/kcl/assemblyMap/importGraph'

export interface InstalledPart {
  module: AssemblyModule
  bodies: string[]
  children: InstalledPart[]
}

export function installedParts(
  graph: Pick<AssemblyGraph, 'root' | 'modules'>,
  available: Set<string>,
  members: ReadonlyMap<string, string[]>
) {
  const visit = (
    module: AssemblyModule,
    bodies: Set<string>,
    ancestors: Set<string>
  ): InstalledPart => {
    const children: InstalledPart[] = []
    const remaining = new Set(bodies)
    ancestors.add(module.path)
    for (const path of module.imports) {
      const child = graph.modules.get(path)
      if (!child || ancestors.has(path)) continue
      // An imported factory and a helper can return the very same installed solid.
      const ids = members.get(path)?.filter((id) => remaining.delete(id))
      if (ids?.length) children.push(visit(child, new Set(ids), ancestors))
    }
    ancestors.delete(module.path)
    if (children.length && remaining.size) {
      children.push({
        module: { ...module, imports: [] },
        bodies: [...remaining],
        children: [],
      })
    }
    return {
      // A shared file can have different installed bounds under each parent.
      module: module.path === graph.root ? module : { ...module },
      bodies: [...bodies],
      children,
    }
  }
  return visit(graph.modules.get(graph.root)!, available, new Set())
}
