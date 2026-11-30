export interface Runner {
  run(fn: () => void | Promise<void>): Promise<void>
}

type Func = () => void | Promise<void>

export class SequentialRunner implements Runner {
  private lock = Promise.resolve()

  run(fn: Func): Promise<void> {
    return new Promise((resolve, reject) => {
      this.lock = this.lock.then(async () => {
        try {
          await fn()
          resolve()
        } catch (error) {
          reject(error)
        }
      })
    })
  }
}

export class ConcurrentRunner implements Runner {
  private _running = 0
  private queue: Array<{
    fn: Func
    resolve: () => void
    reject: (error: unknown) => void
  }> = []

  constructor(public readonly concurrency: number) {
    if (!(concurrency >= 1)) {
      throw new Error('concurrency must be at least 1')
    }
  }

  get running() {
    return this._running
  }

  run(fn: () => void | Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, resolve, reject })
      this.tick()
    })
  }

  private async tick() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      let { fn, reject, resolve } = this.queue.shift()!
      this._running++
      try {
        await fn()
        resolve()
      } catch (error) {
        reject(error)
      }
      this._running--
    }
  }
}
