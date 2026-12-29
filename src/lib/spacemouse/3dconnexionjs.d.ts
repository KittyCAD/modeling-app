declare module '@3dconnexion/3dconnexionjs/build/3dconnexion.module.js' {
  export default class ThreeDconnexion {
    constructor(client: { onConnect(): void })
    connect(): number
    create3dmouse(canvas: HTMLElement, name: string): void
    update3dcontroller(options: unknown): void
    delete3dmouse(): void
    close(): void
  }
}
