import { controllerModule } from '@src/lib/personalPlugins/controllerModule'
import viewSdk from '@src/lib/personalPlugins/editorApi.d.ts.txt?raw'
// The app pins a browser-capable compiler API alongside the native tsc CLI.
import ts from 'typescript-eslint-typescript'
import es5 from 'typescript-eslint-typescript/lib/lib.es5.d.ts?raw'
import core from 'typescript-eslint-typescript/lib/lib.es2015.core.d.ts?raw'
import collection from 'typescript-eslint-typescript/lib/lib.es2015.collection.d.ts?raw'
import iterable from 'typescript-eslint-typescript/lib/lib.es2015.iterable.d.ts?raw'
import symbols from 'typescript-eslint-typescript/lib/lib.es2015.symbol.d.ts?raw'
import objects from 'typescript-eslint-typescript/lib/lib.es2017.object.d.ts?raw'
import arrays from 'typescript-eslint-typescript/lib/lib.es2019.array.d.ts?raw'
import sdk from '/packages/zds-plugin/index.d.ts?raw'
import { checkSource, rules } from '@src/lib/personalPlugins/quality'
import type { Diagnostic, Position } from 'vscode-languageserver-protocol'

const standard = [
  es5,
  core,
  collection,
  iterable,
  symbols,
  objects,
  arrays,
].join('\n')
const defaults = new Map([
  ['/lib.d.ts', standard],
  ['/sdk.d.ts', `declare module '@zoo/zds-plugin' {\n${sdk}\n}`],
])
const options: ts.CompilerOptions = {
  noLib: true,
  types: [],
  allowJs: true,
  checkJs: true,
  allowImportingTsExtensions: true,
  noEmit: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.React,
  skipLibCheck: true,
  strictNullChecks: true,
}

/** An analysis project has no system host. Imports can only resolve in this snapshot. */
export function createLanguageProject() {
  let version = 0
  const files = new Map<string, { text: string; version: string }>()
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib.d.ts',
    getScriptFileNames: () => [...files.keys()],
    getScriptVersion: (path) => files.get(path)?.version ?? '',
    getScriptSnapshot: (path) => {
      const file = files.get(path)
      return file && ts.ScriptSnapshot.fromString(file.text)
    },
    fileExists: (path) => files.has(path),
    readFile: (path) => files.get(path)?.text,
    readDirectory: () => [],
  }
  const service = ts.createLanguageService(host)
  function update(source: Map<string, string>) {
    for (const path of files.keys())
      if (!source.has(path) && !defaults.has(path)) files.delete(path)
    for (const [path, text] of [...source, ...defaults]) {
      if (files.get(path)?.text !== text)
        files.set(path, { text, version: String(++version) })
    }
  }
  function fileFor(path: string) {
    return service.getProgram()?.getSourceFile(path)
  }
  function at(path: string, pos: Position) {
    const file = fileFor(path)
    if (!file || pos.line >= file.getLineStarts().length) return
    return file.getPositionOfLineAndCharacter(pos.line, pos.character)
  }
  function diagnostics(path: string): Diagnostic[] {
    const file = fileFor(path)
    if (!file) return []
    const range = (from: number, to: number) => ({
      start: file.getLineAndCharacterOfPosition(from),
      end: file.getLineAndCharacterOfPosition(to),
    })
    const result: Diagnostic[] = checkSource(path, file.text).map((item) => ({
      source: 'ZDS',
      code: item.rule,
      severity: item.rule === 'permissions/notify' ? 1 : 2,
      message: rules[item.rule],
      range: range(item.from, item.to),
      data: item.fix?.title,
    }))
    for (const d of [
      ...service.getSyntacticDiagnostics(path),
      ...service.getSemanticDiagnostics(path),
    ].slice(0, 60)) {
      if (d.start === undefined) continue
      result.push({
        source: 'TypeScript',
        code: d.code,
        severity: 1,
        message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        range: range(d.start, d.start + (d.length ?? 0)),
      })
    }
    return result
  }
  function complete(path: string, pos: Position) {
    const offset = at(path, pos)
    if (offset === undefined) return []
    return (
      service
        .getCompletionsAtPosition(path, offset, {
          includeCompletionsForModuleExports: false,
        })
        ?.entries.slice(0, 250)
        .map((item) => ({ label: item.name, sortText: item.sortText })) ?? []
    )
  }
  function hover(path: string, pos: Position) {
    const offset = at(path, pos)
    const info =
      offset === undefined
        ? undefined
        : service.getQuickInfoAtPosition(path, offset)
    return info
      ? {
          contents: {
            kind: 'plaintext' as const,
            value: [
              ts.displayPartsToString(info.displayParts),
              ts.displayPartsToString(info.documentation),
            ].join('\n'),
          },
        }
      : null
  }
  function definition(path: string, pos: Position) {
    const offset = at(path, pos)
    if (offset === undefined) return
    const match = service
      .getDefinitionAtPosition(path, offset)
      ?.find((item) => !item.fileName.endsWith('.d.ts'))
    if (!match) return
    const file = fileFor(match.fileName)
    if (!file) return
    const { start, length } = match.textSpan
    return {
      file: match.fileName,
      range: {
        start: file.getLineAndCharacterOfPosition(start),
        end: file.getLineAndCharacterOfPosition(start + length),
      },
    }
  }
  return {
    definition,
    update,
    complete,
    hover,
    diagnostics,
    dispose: () => service.dispose(),
  }
}

/** The type mapping keeps the controller signature but replaces its result with a message. */
export function viewProject(controller: string, modules: Map<string, string>) {
  const files = new Map(modules)
  files.set('/view-sdk.d.ts', viewSdk)
  const declaration = `
type Controller = typeof import('./${controller.replace(/\.tsx?$/, '')}')
type Actions<T> = {[K in keyof T]: T[K] extends (...args:infer Args)=>unknown ? (...args:Args)=>void:never}
type Action = Exclude<{[K in keyof Controller]: Controller[K] extends (...args:never[])=>unknown ? K:never}[keyof Controller],'state'>
export declare function useController():{
 state:ReturnType<Controller['state']>
 actions:Pick<Actions<Controller>,Action>
 pending:boolean
 error:string|null
}`
  files.set('/controller.generated.d.ts', declaration)
  files.set(controllerModule(controller).slice(1) + '.d.ts', declaration)
  return files
}
