import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

/** Only lightweight, non-sensitive view state is included in the prompt.
 * Actions here operate on the presentation. Data changes go through commands. */
export interface AreaAutomation {
  placement?: 'left' | 'right' | 'top' | 'bottom'
  state?: (
    group?: EditorAreaGroup
  ) => Record<string, string | boolean | number | undefined> | undefined
  actions?: readonly {
    id: string
    label: string
    description: string
    run: (
      group: EditorAreaGroup | undefined,
      value: string
    ) => undefined | Error | Promise<undefined | Error>
  }[]
}
