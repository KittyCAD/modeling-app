import { factory, provide } from 'plankton'
import { observe } from '@src/registry/inputs'
import {
  projectCommandsFacet,
  projectClientCommandsService,
} from '@src/lib/zookeeper/registry/contract'
import { connectClientCommands } from '@src/lib/zookeeper/clientCommands'

export const projectCommands = factory({
  key: 'zookeeper.projectCommands',
  dependencies: { groups: observe(projectCommandsFacet) },
  create({ groups }) {
    return {
      items: [
        provide(projectClientCommandsService, {
          connect: (context) =>
            connectClientCommands(
              groups.peek().map((group) => group(context)),
              context.getApiToken
            ),
        }),
      ],
    }
  },
})
