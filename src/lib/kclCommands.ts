import type { CommandExpressionContext } from '@src/lib/commandTypes'
import type { UnitLength } from '@kittycad/lib'
import toast from 'react-hot-toast'

import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { KclManager } from '@src/lang/KclManager'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import {
  addModuleImport,
  insertVariableAndOffsetPathToNode,
} from '@src/lang/modifyAst'
import { setLegacyExperimentalFeatures } from '@src/lib/kcl/modeling/legacyExperimentalFeatures'
import { getNodeFromPath } from '@src/lang/queryAst'
import { getVariableDeclaration } from '@src/lang/queryAst/getVariableDeclaration'
import {
  type PathToNode,
  type VariableDeclarator,
  changeDefaultUnits,
  getAllOperations,
  isPathToNode,
  pathToNodeFromRustNodePath,
  recast,
} from '@src/lang/wasm'
import { relevantFileExtensions } from '@src/lang/wasmUtils'
import {
  clearActiveTextFile,
  flushActiveTextFileWritesForPath,
} from '@src/lib/activeTextFile'
import type { Command, CommandArgumentOption } from '@src/lib/commandTypes'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  DEFAULT_EXPERIMENTAL_FEATURES,
  EXECUTION_TYPE_REAL,
} from '@src/lib/constants'
import { getPathFilenameInVariableCase } from '@src/lib/desktop'
import { isStepFile } from '@src/lib/fileExtensions'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import type { FileEntry, Project } from '@src/lib/project'
import { baseUnitsUnion, warningLevels } from '@src/lib/settings/settingsTypes'
import { err, reportRejection } from '@src/lib/trap'
import type { IndexLoaderData } from '@src/lib/types'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { listImportableProjectFiles } from '@src/lib/projectSession/projectTree'
import { FILE_AND_CODE_EDITOR_COMMAND_SCOPES } from '@src/registry/contracts/commands'

interface KclCommandConfig {
  // TODO: find a different approach that doesn't require
  // special props for a single command
  specialPropsForInsertCommand: {
    providedOptions: ReadonlyArray<CommandArgumentOption<string>>
  }
  kclManager: KclManager
  wasmInstance: ModuleType
  projectData: IndexLoaderData
  settings: {
    defaultUnit: UnitLength
  }
  getProject: () => Project | undefined
  isCurrentEditor: () => boolean
}

const NO_INPUT_PROVIDED_MESSAGE = 'No input provided'
const EXECUTING_MESSAGE =
  'Cannot run command while code is executing. Please try again later.'
const DEFAULT_IMPORT_REPRESENTATION = 'mesh' as const

/** Resolve paths against the live project tree, including files added after the scene opened. */
export function createKclImportCommand(
  commandProps: Pick<
    KclCommandConfig,
    'kclManager' | 'wasmInstance' | 'isCurrentEditor'
  > & {
    getProject: () => FileEntry | undefined
  }
): Command {
  const getImportPath = (projectRelativePath: string) => {
    const project = commandProps.getProject()
    const currentFilePath = commandProps.kclManager.path
    if (!project || !currentFilePath) return projectRelativePath
    return toWebSafePath(
      fsZds.relative(
        fsZds.dirname(currentFilePath),
        fsZds.join(project.path, projectRelativePath)
      )
    )
  }

  return {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    // Keep the persisted shortcut identity stable across the display rename.
    id: 'code:Insert',
    name: 'Import',
    description:
      'Import from a file in the current project directory (formerly Insert)',
    icon: 'import',
    groupId: 'code',
    needsReview: true,
    reviewValidation: async () => {
      if (commandProps.kclManager.isExecuting) {
        return new Error(EXECUTING_MESSAGE)
      }
    },
    args: {
      path: {
        inputType: 'options',
        required: true,
        options: () => {
          const providedOptions: { name: string; value: string }[] = []
          const project = commandProps.getProject()
          const sep = fsZds.sep
          const relevantFiles = relevantFileExtensions(
            commandProps.wasmInstance
          )
          if (project?.name && sep) {
            const importableFiles = listImportableProjectFiles(
              project,
              relevantFiles
            )
            importableFiles.forEach((file) => {
              providedOptions.push({
                name: file.replaceAll(sep, '/'),
                value: file.replaceAll(sep, '/'),
              })
            })
          }
          return providedOptions
        },
        validation: async ({ data }) => {
          const path = getImportPath(data.path)
          const importExists = commandProps.kclManager.ast.body.find(
            (n) =>
              n.type === 'ImportStatement' &&
              ((n.path.type === 'Kcl' && n.path.filename === path) ||
                (n.path.type === 'Foreign' && n.path.path === path))
          )
          if (importExists) {
            return 'This file is already imported, use the Clone command instead.'
            // TODO: see if we can transition to the clone command, see #6515
          }

          return true
        },
      },
      localName: {
        inputType: 'string',
        required: true,
        defaultValue: (context: CommandBarContext) => {
          if (!context.argumentsToSubmit['path']) {
            return
          }

          const path = context.argumentsToSubmit['path'] as string
          return getPathFilenameInVariableCase(path)
        },
        validation: async ({ data }) => {
          const variableExists =
            commandProps.kclManager.variables['__mod_' + data.localName]
          if (variableExists) {
            return 'This variable name is already in use.'
          }

          return true
        },
      },
      representation: {
        displayName: 'Representation',
        description:
          'Choose how this STEP file should be represented in your model.',
        inputType: 'options',
        required: (context) => isStepFile(context.argumentsToSubmit.path),
        hidden: (context) => !isStepFile(context.argumentsToSubmit.path),
        defaultValue: DEFAULT_IMPORT_REPRESENTATION,
        options: [
          {
            name: 'Mesh',
            description:
              'Faster to import. Best when you only need visual reference geometry.',
            value: DEFAULT_IMPORT_REPRESENTATION,
            isCurrent: true,
          },
          {
            name: 'B-rep (experimental)',
            description:
              'Under development and currently supports only simple shapes. Imported geometry is not editable; use Mesh for now.',
            value: 'brep',
          },
        ],
      },
    },
    onSubmit: async (data) => {
      if (!data) {
        return new Error(NO_INPUT_PROVIDED_MESSAGE)
      }

      const { path: projectRelativePath, localName } = data
      const projectPath = commandProps.getProject()?.path
      const editorPath = commandProps.kclManager.path
      if (projectPath) {
        try {
          await flushActiveTextFileWritesForPath(
            fsZds.join(projectPath, projectRelativePath)
          )
        } catch {
          return new Error('Could not save the source file before importing.')
        }
        if (
          !commandProps.isCurrentEditor() ||
          commandProps.kclManager.path !== editorPath ||
          commandProps.getProject()?.path !== projectPath
        ) {
          return new Error('The current KCL file changed. Try importing again.')
        }
      }
      if (commandProps.kclManager.isExecuting) {
        return new Error(EXECUTING_MESSAGE)
      }
      const path = getImportPath(projectRelativePath)
      const representation = isStepFile(path)
        ? (data.representation ?? DEFAULT_IMPORT_REPRESENTATION)
        : undefined

      const { modifiedAst, pathToNode } = addModuleImport({
        ast: commandProps.kclManager.ast,
        path,
        localName,
        representation,
      })
      clearActiveTextFile()
      await updateModelingState(
        modifiedAst,
        EXECUTION_TYPE_REAL,
        commandProps.kclManager,
        {
          focusPath: [pathToNode],
          skipErrorsOnMockExecution: true,
        }
      ).catch(reportRejection)
    },
  }
}

export function createParameterCommand(
  model: Pick<
    KclManager,
    'code' | 'safeParse' | 'wasmInstancePromise' | 'updateCodeEditor'
  >,
  isCurrentEditor: () => boolean,
  expressionContext?: () => CommandExpressionContext
): Command {
  return {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'parameter.create',
    displayName: 'Create parameter',
    description: 'Add a named constant to use in geometry',
    groupId: 'code',
    icon: 'make-variable',
    needsReview: false,
    args: {
      value: {
        inputType: 'kcl',
        expressionContext,
        required: true,
        createVariable: 'force',
        variableName: 'myParameter',
        defaultValue: '5',
      },
    },
    onSubmit: async (data) => {
      if (!data) {
        return new Error(NO_INPUT_PROVIDED_MESSAGE)
      }

      const { value } = data
      if (!('variableName' in value)) {
        return new Error('variable name is required')
      }
      if (!('insertIndex' in value) || typeof value.insertIndex !== 'number') {
        return new Error('insert index is required')
      }
      if (!('valueText' in value) || typeof value.valueText !== 'string') {
        return new Error('value text is required')
      }
      if (!('variableDeclarationAst' in value)) {
        return new Error('variable declaration is required')
      }

      const source = model.code
      const freshAst = await model.safeParse(source, model.wasmInstancePromise)
      if (!freshAst) {
        return new Error('Current code could not be parsed')
      }

      const modifiedAst = structuredClone(freshAst)
      insertVariableAndOffsetPathToNode(value, modifiedAst)

      const newCode = recast(modifiedAst, await model.wasmInstancePromise)
      if (err(newCode)) {
        return new Error(`Failed to create parameter: ${newCode.message}`)
      }

      if (!isCurrentEditor() || model.code !== source) {
        return new Error(
          'The active file changed. Try creating the parameter again.'
        )
      }
      model.updateCodeEditor(newCode, {
        shouldExecute: true,
        shouldWriteToDisk: true,
        shouldAddToHistory: true,
      })
    },
  }
}

export function kclCommands(commandProps: KclCommandConfig): Command[] {
  return [
    {
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      name: 'set-file-units',
      displayName: 'Set file units',
      description:
        'Set the length unit for all dimensions not given explicit units in the current file.',
      needsReview: false,
      groupId: 'code',
      icon: 'code',
      args: {
        unit: {
          required: true,
          inputType: 'options',
          defaultValue:
            commandProps.kclManager.fileSettings.defaultLengthUnit ||
            DEFAULT_DEFAULT_LENGTH_UNIT,
          options: () =>
            Object.values(baseUnitsUnion).map((v) => {
              return {
                name: v,
                value: v,
                isCurrent: commandProps.kclManager.fileSettings
                  .defaultLengthUnit
                  ? v === commandProps.kclManager.fileSettings.defaultLengthUnit
                  : v === DEFAULT_DEFAULT_LENGTH_UNIT,
              }
            }),
        },
      },
      onSubmit: (data) => {
        if (typeof data === 'object' && 'unit' in data) {
          const newCode = changeDefaultUnits(
            commandProps.kclManager.code,
            data.unit,
            commandProps.wasmInstance
          )
          if (err(newCode)) {
            toast.error(`Failed to set per-file units: ${newCode.message}`)
          } else {
            commandProps.kclManager.updateCodeEditor(newCode, {
              shouldExecute: true,
              shouldResetCamera: true,
            })
            toast.success(`Updated per-file units to ${data.unit}.`)
          }
        } else {
          toast.error(
            'Failed to set per-file units: no value provided to submit function. This is a bug.'
          )
        }
      },
    },
    {
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      name: 'set-file-experimental-features',
      displayName: 'Set experimental features flag',
      description: 'Set the experimental features flag in the current file.',
      needsReview: false,
      groupId: 'code',
      icon: 'code',
      args: {
        level: {
          required: true,
          inputType: 'options',
          defaultValue:
            commandProps.kclManager.fileSettings.experimentalFeatures?.type ||
            DEFAULT_EXPERIMENTAL_FEATURES.type,
          options: () =>
            warningLevels.map((l) => {
              return {
                name: l.type,
                value: l.type,
                isCurrent: commandProps.kclManager.fileSettings
                  .experimentalFeatures
                  ? l.type ===
                    commandProps.kclManager.fileSettings.experimentalFeatures
                      .type
                  : l.type === DEFAULT_EXPERIMENTAL_FEATURES.type,
              }
            }),
        },
      },
      onSubmit: (data) => {
        awaitWasmAndSubmit().catch(reportRejection)

        async function awaitWasmAndSubmit() {
          const level =
            typeof data === 'object' && data !== null && 'level' in data
              ? warningLevels.find((level) => level.type === data.level)
              : undefined
          if (!level) {
            toast.error(
              'Failed to set experimental features level: no valid value provided to submit function. This is a bug.'
            )
            return
          }
          const result = await setLegacyExperimentalFeatures(
            commandProps.kclManager,
            level
          )
          if (err(result)) {
            toast.error(
              `Failed to set file experimental features level: ${result.message}`
            )
            return
          }
          toast.success(
            `Updated file experimental features level to ${level.type}.`
          )
        }
      },
    },
    createKclImportCommand(commandProps),
    {
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      name: 'format-code',
      displayName: 'Format Code',
      description: 'Nicely formats the KCL code in the editor.',
      needsReview: false,
      groupId: 'code',
      icon: 'code',
      onSubmit: () => {
        commandProps.kclManager.format().catch(reportRejection)
      },
    },
    createParameterCommand(
      commandProps.kclManager,
      commandProps.isCurrentEditor
    ),
    createEditParameterCommand(commandProps),
  ]
}

export function createEditParameterCommand(
  commandProps: Pick<
    KclCommandConfig,
    'kclManager' | 'wasmInstance' | 'isCurrentEditor'
  >,
  expressionContext?: () => CommandExpressionContext
): Command {
  return {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'parameter.edit',
    displayName: 'Edit parameter',
    description: 'Edit the value of a named constant',
    groupId: 'code',
    icon: 'make-variable',
    needsReview: false,
    args: {
      nodeToEdit: {
        displayName: 'Name',
        inputType: 'options',
        valueSummary: (nodeToEdit: PathToNode) => {
          const node = getNodeFromPath<VariableDeclarator>(
            commandProps.kclManager.ast,
            nodeToEdit,
            commandProps.wasmInstance,
            'VariableDeclarator',
            true
          )
          if (err(node) || node.node.type !== 'VariableDeclarator')
            return 'Error'
          return node.node.id.name || ''
        },
        required: true,
        options() {
          return getAllOperations(
            commandProps.kclManager.execState.operations
          ).flatMap((op) => {
            if (op.type !== 'VariableDeclaration') return []
            if (op.value.type !== 'Number') return []
            const value = pathToNodeFromRustNodePath(op.nodePath).slice(0, -1)
            return { name: op.name, value }
          })
        },
      },
      value: {
        inputType: 'kcl',
        expressionContext,
        required: true,
        defaultValue(commandBarContext) {
          const nodeToEdit = commandBarContext.argumentsToSubmit.nodeToEdit
          if (!nodeToEdit || !isPathToNode(nodeToEdit)) return '5'
          const node = getNodeFromPath<VariableDeclarator>(
            commandProps.kclManager.ast,
            nodeToEdit,
            commandProps.wasmInstance,
            'VariableDeclarator'
          )
          if (err(node) || node.node.type !== 'VariableDeclarator')
            return 'Error'
          const variableName = node.node.id.name || ''
          if (typeof variableName !== 'string') return '5'
          const variableNode = getVariableDeclaration(
            commandProps.kclManager.ast,
            variableName
          )
          if (!variableNode) return '5'
          const code = commandProps.kclManager.code.slice(
            variableNode.declaration.init.start,
            variableNode.declaration.init.end
          )
          return code
        },
        createVariable: 'disallow',
      },
    },
    onSubmit: (data) => {
      if (!data) {
        return new Error(NO_INPUT_PROVIDED_MESSAGE)
      }

      if (!commandProps.isCurrentEditor()) {
        return new Error('The editor is no longer active.')
      }

      // Get the variable AST node to edit
      const { nodeToEdit, value } = data
      const newAst = structuredClone(commandProps.kclManager.ast)
      const variableNode = getNodeFromPath<Node<VariableDeclarator>>(
        newAst,
        nodeToEdit,
        commandProps.wasmInstance
      )

      if (
        err(variableNode) ||
        variableNode.node.type !== 'VariableDeclarator' ||
        !variableNode.node
      ) {
        return new Error('No variable found, this is a bug')
      }

      // Mutate the variable's value
      variableNode.node.init = value.valueAst

      updateModelingState(
        newAst,
        EXECUTION_TYPE_REAL,
        commandProps.kclManager
      ).catch(reportRejection)
    },
  }
}
