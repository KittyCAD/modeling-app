import type { CompilationIssue } from '@rust/kcl-lib/bindings/CompilationIssue'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { Program } from '@rust/kcl-lib/bindings/Program'
import { traverse } from '@src/lang/queryAst'
import { clearActiveTextFile } from '@src/lib/activeTextFile'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { webSafePathSplit } from '@src/lib/pathUtils'
import {
  needsNativeVerification,
  type StepConversion,
  stepConversions,
  validateConversionFiles,
} from '@src/lib/stepConversion'
import { getInVariableCase } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'

const saves = new Map<string, Promise<string>>()
const imports = new WeakMap<ProjectSessionService, Promise<void>>()

function resultModulePath(projectPath: string, entrypoint: string) {
  const relative = getRelativePathIfContained(projectPath, entrypoint)
  if (
    !relative ||
    !relative.endsWith('.kcl') ||
    fsZds.relative(fsZds.join(projectPath, 'main.kcl'), entrypoint) === ''
  ) {
    return undefined
  }
  return toWebSafePath(relative)
}

export async function saveStepConversionResult(
  job: StepConversion,
  session: ProjectSessionService
): Promise<string> {
  if (job.status !== 'completed' || needsNativeVerification(job)) {
    return Promise.reject(new Error('This conversion is not ready to open.'))
  }
  const savedPath =
    job.savedPath ??
    stepConversions
      .getSnapshot()
      .find(
        (current) =>
          current.id === job.id &&
          current.ownerId === job.ownerId &&
          current.projectPath === job.projectPath &&
          current.attempts === job.attempts
      )?.savedPath
  if (savedPath) {
    if (!resultModulePath(job.projectPath, savedPath)) {
      return Promise.reject(
        new Error(
          'The saved conversion must be a separate KCL file in its original project.'
        )
      )
    }
    return savedPath
  }

  const key = JSON.stringify([job.ownerId, job.id, job.attempts])
  const pending = saves.get(key)
  if (pending) {
    return pending
  }
  const files = validateConversionFiles(job.files)
  const directory = fsZds.join(
    job.projectPath,
    `converted-${crypto.randomUUID()}`
  )
  const saving = session
    .storageFor(job.projectPath)
    .batch(job.projectPath, async (operations) => {
      await operations.createDirectory(directory)
      for (const [name, code] of Object.entries(files)) {
        const destination = fsZds.join(directory, ...webSafePathSplit(name))
        const parent = fsZds.dirname(destination)
        if (parent !== directory) {
          await ensureDirectory(operations, parent)
        }
        await operations.createFile(destination, code)
      }
      return fsZds.join(directory, 'main.kcl')
    })
    .then(async (entrypoint) => {
      await stepConversions.savePath(job.id, entrypoint)
      return entrypoint
    })
  saves.set(key, saving)
  try {
    return await saving
  } finally {
    saves.delete(key)
  }
}

function appendPartImport(
  code: string,
  modulePath: string,
  sourceName: string,
  wasm: ModuleType
) {
  const [ast, issues]: [Node<Program> | null, CompilationIssue[]] =
    wasm.parse_wasm(code)
  if (!ast || issues.some((issue) => issue.severity !== 'Warning')) {
    return new Error(
      'Fix the syntax errors in main.kcl before importing the part.'
    )
  }
  // A previous import may have been renamed, moved, or used in another operation.
  const existingImport = ast.body.find(
    (statement) =>
      statement.type === 'ImportStatement' &&
      statement.path.type === 'Kcl' &&
      statement.selector.type === 'None' &&
      fsZds.relative(statement.path.filename, modulePath) === ''
  )
  const base =
    getInVariableCase(
      `converted ${sourceName.replace(/\.(?:step|stp)$/i, '')}`
    ) ?? 'convertedPart'
  const newline = code.includes('\r\n') ? '\r\n' : '\n'
  const separator =
    !code || code.endsWith(newline + newline)
      ? ''
      : code.endsWith(newline)
        ? newline
        : newline + newline
  if (
    existingImport?.type === 'ImportStatement' &&
    existingImport.selector.type === 'None'
  ) {
    const alias = existingImport.selector.alias?.name
    if (!alias) {
      return code
    }
    let referenced = false
    traverse(ast, {
      enter(node) {
        if (node.type === 'Name' && node.name.name === alias) {
          referenced = true
        }
      },
    })
    return referenced ? code : `${code}${separator}${alias}${newline}`
  }
  let alias = base
  let suffix = 2
  while (code.includes(alias)) {
    alias = base + suffix++
  }
  return `${code}${separator}import ${JSON.stringify(modulePath)} as ${alias}${newline}${alias}${newline}`
}

async function importIntoEditor(
  job: StepConversion,
  session: ProjectSessionService
) {
  const entrypoint = await saveStepConversionResult(job, session)
  const modulePath = resultModulePath(job.projectPath, entrypoint)
  if (!modulePath) {
    return Promise.reject(
      new Error('Cannot import the project entrypoint into itself.')
    )
  }
  const main = fsZds.join(job.projectPath, 'main.kcl')
  const storage = session.storageFor(job.projectPath)
  const availability = storage.writeAvailability.peek()
  if (!availability.writable) {
    return Promise.reject(new Error(availability.reason))
  }
  await storage.batch(job.projectPath, async (operations) => {
    if (!(await operations.exists(entrypoint))) {
      return Promise.reject(
        new Error('The saved conversion file could not be found.')
      )
    }
    if (!(await operations.exists(main))) {
      try {
        await operations.createFile(main, '')
      } catch (error) {
        if (!(error instanceof FileAlreadyExists)) {
          return Promise.reject(error)
        }
      }
    }
  })
  clearActiveTextFile()
  if (session.getProject()?.executingPath !== main) {
    await session.openFile(main, { projectPath: job.projectPath })
  }
  const project = session.getProject()
  const editor = project?.executingEditor.peek()
  const isCurrent = () =>
    session.getProject() === project &&
    project?.executingEditor.peek() === editor &&
    editor?.path === main
  if (!project || project.path !== job.projectPath || !editor || !isCurrent()) {
    return Promise.reject(
      new Error('The original project’s main.kcl could not be opened.')
    )
  }
  await project.modelingReady
  await project.reloadFilesFromStorage(isCurrent)
  const wasm = await editor.wasmInstancePromise
  if (!isCurrent()) {
    return Promise.reject(
      new Error('The active project changed before the import finished.')
    )
  }
  const updated = appendPartImport(
    editor.code,
    modulePath,
    job.source.name,
    wasm
  )
  if (updated instanceof Error) {
    return Promise.reject(updated)
  }
  if (updated !== editor.code) {
    editor.updateCodeEditor(updated, {
      shouldExecute: true,
      shouldAddToHistory: true,
      shouldWriteToDisk: true,
    })
    if (editor.code !== updated) {
      return Promise.reject(new Error('Could not update main.kcl.'))
    }
  }
  if (!(await editor.flushWriteToFile())) {
    return Promise.reject(new Error('Could not save the import in main.kcl.'))
  }
}

export function importStepConversionToMain(
  job: StepConversion,
  session: ProjectSessionService
): Promise<void> {
  const run = () => importIntoEditor(job, session)
  const pending = (imports.get(session) ?? Promise.resolve()).then(run, run)
  imports.set(session, pending)
  return pending.finally(() => {
    if (imports.get(session) === pending) {
      imports.delete(session)
    }
  })
}
