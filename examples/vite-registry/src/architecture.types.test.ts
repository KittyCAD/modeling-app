import { contribute, factory } from './architecture.ts'
import { createRegistry } from './registry.ts'
import { workspace } from './workspace-contract.ts'
import type { HeaderItem, StatusItem } from './workspace-contract.ts'

function expectType<T>(_value: T) {}

const details = factory({ create: () => ({ exports: { count: 1 } }) })
const extension = factory({
  dependencies: { details },
  create: ({ details }) => {
    expectType<number>(details.count)
    // @ts-expect-error The dependency exports a number, so string methods are invalid.
    details.count.toUpperCase()

    return {
      exports: undefined,
      items: [
        contribute(workspace.header, { id: 'details', label: details.count.toFixed() }),
      ],
    }
  },
})

// @ts-expect-error Only header items can advertise a toolbar action.
contribute(workspace.status, { id: 'load', label: 'Load', action: 'toggle-demo' })

const registry = createRegistry(workspace, [extension])
expectType<readonly HeaderItem[]>(registry.read(workspace.header))
expectType<readonly StatusItem[]>(registry.read(workspace.status))
// @ts-expect-error A header facet read cannot be used as a status facet read.
expectType<readonly StatusItem[]>(registry.read(workspace.header))
