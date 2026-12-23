import type { PendingLaunch } from '@src/lib/navigation/launch'
import type { ReactNode } from 'react'
import type { Entry } from '@src/lib/navigation/entry'
import type { createReactRouterNavigation } from '@src/lib/navigation/reactRouterAdapter'

export type LoadInput = {
  request: Request
  params: Record<string, string | undefined>
}
export type Load = (input: LoadInput) => unknown
export function redirect(destination: string) {
  return new Response(null, { status: 302, headers: { Location: destination } })
}

/** A workspace keeps its mounted view across changes to its dialog. */
export type Screen = {
  path: string
  loader?: Load
  element?: ReactNode
  dialogs?: Record<string, ReactNode>
}
export type Change = 'PUSH' | 'REPLACE' | 'POP'
export type Presentation = {
  launch?: PendingLaunch
  entry: Entry
  view: ReactNode
  dialog?: ReactNode
  failure?: { error: unknown }
}

export type Navigation = ReturnType<typeof createReactRouterNavigation>
