import { deferOperation } from '@src/lib/commands/operation'
import { factory } from 'plankton'
import { modelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { observeService } from '@src/registry/inputs'
import {
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

export const panelCommandIds = {
  openMeasureTool: 'zds.engineScene.openMeasureTool',
  openPhysicalAnalysisTool: 'zds.engineScene.openPhysicalAnalysisTool',
} as const

const panels = [
  {
    service: 'measurement',
    id: panelCommandIds.openMeasureTool,
    binding: 'engine-scene.measure.open',
    key: 'shift+m',
    icon: 'ruler',
    title: 'Open measure tool',
    description:
      'Open the measurement panel for the current modeling selection.',
  },
  {
    service: 'physicalAnalysis',
    id: panelCommandIds.openPhysicalAnalysisTool,
    binding: 'engine-scene.physical-analysis.open',
    key: 'shift+p',
    icon: 'scales',
    title: 'Open physical analysis tool',
    description:
      'Open the physical analysis panel for the whole modeling scene.',
  },
] as const

/** The palette can take focus. Resolve the most recent mounted Modeling pane in this project. */
export const panelCommands = factory({
  dependencies: {
    target: modelingPaneTarget,
    views: observeService(modelingViewContextsService),
  },
  create: ({ target, views }) => {
    function current() {
      const contexts = views.current.value?.value
      if (!contexts) return
      const view = target.preferred(
        target.modelingViews().filter((view) => contexts.has(view))
      )
      return view && contexts.get(view)
    }
    return {
      items: panels.flatMap((panel) => [
        provideCommand({
          id: panel.id,
          name: panel.id,
          groupId: 'engineScene',
          displayName: panel.title,
          description: panel.description,
          icon: panel.icon,
          needsReview: false,
          scopes: [MODE_MODELING_COMMAND_SCOPE],
          get disabled() {
            return !current()
          },
          operation: deferOperation(() => {
            const context = current()
            if (!context) return false
            context[panel.service].open()
            return true
          }),
        }),
        provideKeymapItem({
          id: panel.binding,
          title: panel.title,
          source: 'Engine scene',
          when: [MODE_MODELING_COMMAND_SCOPE],
          keystrokes: [panel.key],
          command: panel.id,
        }),
      ]),
    }
  },
})
