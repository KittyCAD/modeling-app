/** Keep chat context independent of the editor compiler and sandbox. */
export const matchesPluginSource = ({ src }: { src: string }) =>
  /\.zds\.[jt]s$/i.test(src)

export const pluginAuthoringContext = [
  'This file is a self-contained ZDS personal plugin. Default-export { metadata, activate(zds) {} }.',
  'Use literal metadata with id, name, apiVersion: 1, permissions and optional version like "0.1.0".',
  'Bundle private helpers in this file. Never use dependencies, runtime imports or require. In TypeScript use import type { Plugin } from "@zoo/zds-plugin" and satisfies Plugin.',
  'Contribute through zds.contribute during activation. Request only the permissions the plugin uses.',
].join(' ')
