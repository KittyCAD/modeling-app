export interface ProjectWriteLease {
  release(): void
}

export class ProjectWriteLocks {
  private readonly held = new Map<string, Promise<void>>()

  whenAvailable(projectPath: string): Promise<void> {
    return this.held.get(projectPath) ?? Promise.resolve()
  }

  acquire(projectPath: string): ProjectWriteLease | Error {
    if (this.held.has(projectPath)) {
      return new Error('Another conversation is writing to this project.')
    }
    const { promise, resolve } = Promise.withResolvers<undefined>()
    this.held.set(projectPath, promise)
    return {
      release: () => {
        if (this.held.get(projectPath) !== promise) return
        this.held.delete(projectPath)
        resolve(undefined)
      },
    }
  }
}
