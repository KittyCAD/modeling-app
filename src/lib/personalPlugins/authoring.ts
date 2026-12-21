/** Keep chat context independent of the editor compiler and sandbox. */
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
