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
    ancestors.add(module.path)
    for (const path of module.imports) {
      if (ancestors.has(path)) continue
      const ids = members.get(path)?.filter((id) => bodies.has(id))
      if (ids?.length)
        children.push(visit(graph.modules.get(path)!, new Set(ids), ancestors))
    }
    ancestors.delete(module.path)
    return {
      // A shared file can have different installed bounds under each parent.
      module: module.path === graph.root ? module : { ...module },
      bodies: [...bodies],
      children,
    }
  }
  return visit(graph.modules.get(graph.root)!, available, new Set())
}
