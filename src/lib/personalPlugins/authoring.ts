/** Keep chat context independent of the editor compiler and sandbox. */
export const matchesPluginSource = ({ src }: { src: string }) =>
  /\.zds\.[jt]s$/i.test(src)
