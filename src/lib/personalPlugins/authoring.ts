import { checkSource, rules, type Rule } from '@src/lib/personalPlugins/quality'
import { findPluginDeclaration } from '@src/lib/personalPlugins/metadata'

export const matchesPluginSource = ({ src }: { src: string }) =>
  /\.zds\.[jt]s$/i.test(src)

export const pluginAuthoringContext = [
  'This file is a self-contained ZDS personal plugin. Default-export { metadata, activate(zds) {} }.',
  'Use literal metadata with id, name, apiVersion: 1, permissions and optional version like "0.1.0".',
  'Bundle private helpers in this file. Never use dependencies, runtime imports or require. In TypeScript use import type { Plugin } from "@zoo/zds-plugin" and satisfies Plugin.',
  'For shared capabilities use literal provides and requires arrays of provider/name strings like "fasteners/catalog". Never append a version suffix. Only provide under your own plugin ID. These gate activation. For calls use zds.services<PluginContracts>().call(id, method, input) from an installed command with plugin.call. The provider registers .provide(id, methods) during activation with plugin.serve as its only permission. Callers can also request ui.notify. Never combine these with document access.',
  'Describe typed services in export interface PluginContracts with quoted capability IDs and inline methods like find: (q: { diameter: number }) => { length: number }[]. Preserve accepted inputs and guaranteed results on updates.',
  'Contribute through zds.contribute during activation. Request only the permissions the plugin uses.',
].join(' ')

const editorGuidance = [
  'This file belongs to a ZDS editor plugin. Keep literal metadata and editor: {controller, view} with local paths in the .zds.ts entry. Use permissions: [] for preview.',
  'Export state() and synchronous actions from the controller. In the React view import useController from "./controller.generated". Call actions through that hook. Never import one runtime into the other.',
  'Use Surface, Toolbar, Button and NumberField from "@zoo/ui". Inherit Studio colors and supply labels. Keep design data local. Studio owns approval.',
].join(' ')

/** Only stable rule identifiers and Studio-authored guidance enter a requested chat.
 * No worker messages, diagnostic text from TypeScript, or runtime values. */
export function pluginPrompt(
  path: string,
  source: string,
  previewRules?: readonly Rule[]
) {
  const entry = matchesPluginSource({ src: path })
  if (!entry && !previewRules) return
  const declaration =
    entry && source.length <= 128000 ? findPluginDeclaration(source) : undefined
  const multi =
    previewRules !== undefined ||
    (declaration && !(declaration instanceof Error) && declaration.editor)
  const context = multi ? editorGuidance : pluginAuthoringContext
  const ids = new Set([
    ...(previewRules ?? []),
    ...checkSource(path, source).map((f) => f.rule),
  ])
  const checks = Object.keys(rules)
    .filter((id) => ids.has(id as Rule))
    .map((id) => ({ rule: id, message: rules[id as Rule] }))
  return checks.length
    ? context + ' Review these Studio checks: ' + JSON.stringify(checks)
    : context
}
