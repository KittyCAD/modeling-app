import { posix } from '@chainner/node-path'
import { isSafeProjectArchivePath } from '@src/lib/cloudProjects/runtime/archiveContents'
import { isExcludedProjectPath } from '@src/lib/cloudProjects/runtime/paths'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { ProjectFilePath } from '@src/lib/workspaces/scope'
import * as Schema from 'effect/Schema'

export interface ModelFile {
  path: string
  size: number
}

export type ModelWarning = {
  fingerprint: string
  reason: 'unverified' | 'unavailable'
}

// New requests follow a path. Only a saved attachment carried across a
// model replacement can be waiting for a keep/remove decision.
export type Drawing = { path: string } & (
  | { version?: undefined; pending?: false }
  | { version: string; pending?: boolean }
)
export interface Part {
  project: {
    root: string
    id?: string
    version?: string
    transferToOrgId?: string
    fileCount?: number
    destinationLibrary?: string
    pdfs: string[]
    size?: number
  }
  drawings?: Drawing[]
  modelWarning?: ModelWarning
  source: string
  entry: string
  files: { path: string; data: Blob }[]
}

export function needsCloudLibrary(part: Part | undefined) {
  const source = part?.project
  return !!source && (!source.id || !!source.transferToOrgId)
}

export class BodyCheckError extends Error {
  readonly entry: string
  readonly project: Pick<Part['project'], 'root' | 'id' | 'version'>

  constructor({ entry, project }: Part, message: string) {
    super(message)
    this.entry = entry
    this.project = {
      root: project.root,
      id: project.id,
      version: project.version,
    }
  }
}

export class EngineUnavailableError extends BodyCheckError {
  constructor(part: Part) {
    super(
      part,
      'The modeling engine is temporarily unavailable. We couldn’t analyze ' +
        part.entry +
        '.'
    )
  }
}

export class MultipleSolidsError extends BodyCheckError {
  constructor(part: Part) {
    super(part, part.entry + ' contains multiple solid bodies.')
  }
}

export const partExtension = /\.kcl$/i
export const stepExtension = /\.ste?p$/i
export const foreignImportMessage =
  'This model imports geometry. Export the finished part as STEP, including your edits. Add it to this project and choose it from Project Files.'

const projectOnly = 'Choose a saved KCL, STEP, or STP model from Project Files.'

export function sameProject(
  a: Pick<Part['project'], 'root' | 'id'>,
  b: Pick<Part['project'], 'root' | 'id'>
) {
  return a.id === b.id && (!!a.id || a.root === b.root)
}

export function isProjectPdf(path: string) {
  return (
    /\.pdf$/i.test(path) &&
    isSafeProjectArchivePath(path) &&
    !isExcludedProjectPath(path)
  )
}

function validPath(path: string) {
  return Schema.is(ProjectFilePath)(path) && !/(^|\/)\.|["\r\n]/.test(path)
}

export function isModelEntry(path: string) {
  return (
    (partExtension.test(path) || stepExtension.test(path)) && validPath(path)
  )
}

// A selection always has a first model to supply the project. Revisions
// can combine versions, but never projects or duplicate model paths.
export function parseSelection<P extends Part>(
  parts: readonly P[],
  mode: 'draft' | 'submission' | 'revision' = 'submission'
): readonly [P, ...P[]] | Error {
  const draft = mode === 'draft'
  const revision = mode === 'revision'
  if (!parts.length || parts.length > 100)
    return new Error('Choose between 1 and 100 models.')
  const [head, ...tail] = parts
  const first = head.project
  const paths = new Set<string>()
  for (const part of parts) {
    const { project, entry } = part
    if (!project || !isModelEntry(entry)) return new Error(projectOnly)
    if (paths.has(entry)) return new Error('Choose each model only once.')
    paths.add(entry)
    if (
      !sameProject(project, first) ||
      (!draft &&
        (project.transferToOrgId !== first.transferToOrgId ||
          (!revision && project.version !== first.version)))
    )
      return new Error('Choose models from the same saved project and version.')
    if (project.id) {
      if (
        !project.id.trim() ||
        (!draft && !project.version?.trim()) ||
        part.files.length
      )
        return new Error('Choose the model again from its saved project.')
    } else if (
      revision ||
      !project.root ||
      project.version ||
      project.transferToOrgId ||
      ((!draft || part.files.length > 0) && part.files[0]?.path !== entry)
    ) {
      return new Error(projectOnly)
    }
    if (stepExtension.test(entry)) {
      if (part.files.length > 1) return new Error(projectOnly)
    } else if (part.files.some(({ path }) => !partExtension.test(path)))
      return new Error(foreignImportMessage)
    for (const drawing of part.drawings ?? []) {
      if (!isProjectPdf(drawing.path) || 'data' in drawing)
        return new Error('Choose a supporting PDF from this project.')
      if (draft) continue
      if (
        (project.id && !drawing.version?.trim()) ||
        (!revision && drawing.version !== project.version)
      )
        return new Error(
          'Choose a saved PDF from the selected project version.'
        )
    }
  }
  return [head, ...tail]
}

export function readImports(wasm: ModuleType) {
  return async (data: Blob) => {
    const { parse } = await import('@src/lang/wasm')
    const result = parse(await data.text(), wasm)
    if (
      isErr(result) ||
      !result.program ||
      result.errors.length ||
      !result.program.body.length
    )
      return new Error(
        'Fix the KCL syntax or choose a nonempty model before submitting.'
      )
    const paths: string[] = []
    let foreign = false
    const { traverse } = await import('@src/lang/queryAst')
    traverse(result.program, {
      enter(node) {
        if (node.type !== 'ImportStatement') return
        if (node.path.type === 'Kcl') paths.push(node.path.filename)
        if (node.path.type === 'Foreign') foreign = true
      },
    })
    return foreign ? new Error(foreignImportMessage) : paths
  }
}

// Resolve just the selected part's dependencies, never an entire project directory.
export async function capturePart(
  source: string,
  entry: string,
  read: (path: string) => Promise<Blob | undefined>,
  imports: (data: Blob) => Promise<string[] | Error>,
  project: Part['project']
): Promise<Part | Error> {
  if (!isModelEntry(entry)) return new Error(projectOnly)
  const paths = new Set([entry])
  const files: Part['files'] = []
  for (const path of paths) {
    const safe =
      project.id && path !== entry
        ? isSafeProjectArchivePath(path) && !isExcludedProjectPath(path)
        : validPath(path)
    if (!safe) return new Error('Choose files inside the project.')
    if (path !== entry && !partExtension.test(path))
      return new Error(foreignImportMessage)
    const data = await read(path)
    if (!data) return new Error('Save ' + path + ' in this project first.')
    if (!data.size) return new Error(path + ' is empty.')
    files.push({ path, data })
    if (stepExtension.test(path)) break
    const dependencies = await imports(data)
    if (isErr(dependencies)) return dependencies
    for (const name of dependencies) {
      if (posix.isAbsolute(name) || name.includes('\\'))
        return new Error('Imports must be relative to this project.')
      paths.add(posix.join(posix.dirname(path), name))
    }
  }
  return { source, entry, files, project }
}
