import { lazy } from 'react'
import type * as ProjectViewModule from '@src/lib/projectSession/next/ProjectView'

let loaded: typeof ProjectViewModule | undefined

// Importing the canvas at registry startup would initialize UI too early.
export async function loadProjectView() {
  loaded = await import('@src/lib/projectSession/next/ProjectView')
  return loaded
}

const LazyProjectView = lazy(async () => ({
  default: (await loadProjectView()).ProjectView,
}))

// React.lazy suspends on first render even after the module was imported.
// A prepared project can replace Home without an intervening loading frame.
export function projectViewForOpening() {
  return loaded?.ProjectView ?? LazyProjectView
}
