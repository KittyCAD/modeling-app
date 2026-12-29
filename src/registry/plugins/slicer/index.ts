import { deferOperation } from '@src/lib/commands/operation'
import { useSignals } from '@preact/signals-react/runtime'
import { useAppState } from '@src/AppState'
import { useNetworkContext } from '@src/hooks/useNetworkContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import type { Command } from '@src/lib/commandTypes'
import { selectCommand } from '@src/lib/commandUtils'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import { isDesktop } from '@src/lib/isDesktop'
import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import {
  layoutActionLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import {
  observations as commandsObservations,
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import {
  observations as fileOperationsObservations,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import {
  EXPORT_TO_SLICER_ACTION_TYPE,
  EXPORT_TO_SLICER_COMMAND_GROUP_ID,
  EXPORT_TO_SLICER_COMMAND_ID,
  EXPORT_TO_SLICER_COMMAND_NAME,
  SLICER_PLUGIN_ID,
} from '@src/registry/plugins/slicer/constants'
import { exportCurrentPartToSlicer } from '@src/registry/plugins/slicer/exportCurrentPartToSlicer'
import {
  getSlicerExportDefinition,
  SLICER_COMMAND_OPTIONS,
  type SlicerId,
} from '@src/registry/plugins/slicer/slicerDefinitions'
import {
  factory as defineFactory,
  contribute,
  type InputOf,
  type Factory,
} from 'plankton'
type ExportToSlicerCommandArgs = {
  slicer: SlicerId
}
function createUseExportToSlicerDisabled({
  getOutput,
}: {
  getOutput: () => ModelingDocument['output']
}) {
  return function useExportToSlicerDisabled() {
    useSignals()
    const { overallState, immediateState } = useNetworkContext()
    const { isStreamReady } = useAppState()
    const output = getOutput()
    const engineIsBusyOrUnavailable =
      !output ||
      (overallState !== NetworkHealthState.Ok &&
        overallState !== NetworkHealthState.Weak) ||
      output.isExecutingSignal.value ||
      immediateState.type !== EngineConnectionStateType.ConnectionEstablished ||
      !isStreamReady
    return engineIsBusyOrUnavailable
      ? 'Need engine connection to export'
      : undefined
  }
}
function getSubmittedSlicerId(data: unknown): SlicerId | undefined {
  if (!data || typeof data !== 'object' || !('slicer' in data)) {
    return undefined
  }
  const slicer = (data as Partial<ExportToSlicerCommandArgs>).slicer
  return getSlicerExportDefinition(slicer) ? slicer : undefined
}
function createExportToSlicerCommand({
  getOutput,
  getFileOperations,
}: {
  getOutput: () => ModelingDocument['output']
  getFileOperations: () => FileOperationsRegistryService
}): Command {
  return {
    scopes: [MODE_MODELING_COMMAND_SCOPE],
    id: EXPORT_TO_SLICER_COMMAND_ID,
    name: EXPORT_TO_SLICER_COMMAND_NAME,
    displayName: EXPORT_TO_SLICER_COMMAND_NAME,
    description: 'Export the current part as STL and open it in a slicer.',
    icon: 'printer3d',
    groupId: EXPORT_TO_SLICER_COMMAND_GROUP_ID,
    hide: 'web',
    needsReview: false,
    args: {
      slicer: {
        displayName: 'Slicer',
        inputType: 'options',
        required: true,
        options: SLICER_COMMAND_OPTIONS,
        valueSummary: (value) =>
          getSlicerExportDefinition(value)?.slicerName ?? String(value),
      },
    },
    operation: deferOperation((data) => {
      const definition = getSlicerExportDefinition(getSubmittedSlicerId(data))
      if (!definition) {
        return new Error('Select a slicer to export to.')
      }
      const output = getOutput()
      if (!output) {
        return new Error('No active modeling context')
      }
      return exportCurrentPartToSlicer(definition, {
        output,
        fileOperations: getFileOperations(),
      })
    }),
  }
}
const exportToSlicerSidebarItem: Factory = defineFactory({
  dependencies: {
    commands: commandsObservations,
    views: observeService(modelingViewContextsService),
    fileOperations: fileOperationsObservations,
  },
  key: 'slicer.left-toolbar.item',
  create: ({
    commands: commandsInputs,
    views,
    fileOperations: fileOperationsInputs,
  }) => {
    const getCommandSystem = () =>
      commandsInputs.commandSystemService.required()
    const getDocument = () => {
      const view =
        commandsInputs.contextualCommandsService.current.value?.commandSource
          .value?.view
      const doc = view && views.current.value?.value.get(view)?.document?.value
      return doc && !doc.signal.aborted ? doc : undefined
    }
    const getOutput = () => getDocument()?.output
    const exportToSlicerCommand = createExportToSlicerCommand({
      getOutput,
      getFileOperations: () =>
        fileOperationsInputs.fileOperationsService.required(),
    })
    exportToSlicerCommand.prepare = () => {
      const doc = getDocument()
      if (!doc?.output) return
      return createExportToSlicerCommand({
        getOutput: () => (doc.signal.aborted ? undefined : doc.output),
        getFileOperations: () =>
          fileOperationsInputs.fileOperationsService.required(),
      })
    }
    const useExportToSlicerDisabled = createUseExportToSlicerDisabled({
      getOutput,
    })
    const _layoutActionLibraryContribution: InputOf<
      typeof layoutActionLibraryFacet
    > = {
      [EXPORT_TO_SLICER_ACTION_TYPE]: {
        useHidden: () => !isDesktop(),
        useDisabled: useExportToSlicerDisabled,
        execute: () => {
          selectCommand(getCommandSystem(), {
            name: EXPORT_TO_SLICER_COMMAND_NAME,
            groupId: EXPORT_TO_SLICER_COMMAND_GROUP_ID,
          })
        },
      },
    } satisfies InputOf<typeof layoutActionLibraryFacet>
    const _layoutContributionsContribution: InputOf<
      typeof layoutContributionsFacet
    > = {
      id: 'slicer.left-toolbar.action',
      kind: 'action',
      action: {
        id: 'export-to-slicer',
        label: EXPORT_TO_SLICER_COMMAND_NAME,
        icon: 'printer3d',
        actionType: EXPORT_TO_SLICER_ACTION_TYPE,
      },
      placement: {
        targetPaneId: DefaultLayoutToolbarID.Left,
        position: 'end',
      },
    } satisfies InputOf<typeof layoutContributionsFacet>
    return {
      items: [
        provideCommand(exportToSlicerCommand),
        contribute(
          layoutActionLibraryFacet,
          () => _layoutActionLibraryContribution
        ),
        contribute(
          layoutContributionsFacet,
          () => _layoutContributionsContribution
        ),
      ],
    }
  },
})
const slicer = createZdsPlugin({
  id: SLICER_PLUGIN_ID,
  title: 'Slicer export',
  description:
    'Adds an Export to Slicer command that exports the current part as STL and opens it in the selected slicer.',
  items: [exportToSlicerSidebarItem],
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: SLICER_PLUGIN_ID,
    description: 'Whether the Slicer export plugin is enabled.',
    hideOnLevel: 'project',
    hideOnPlatform: 'web',
    userToml: { sectionKey: 'plugins', tomlKey: SLICER_PLUGIN_ID },
  },
})
export const order = 30
export default slicer
