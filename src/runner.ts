export interface Runner {
  clone(): Runner
  run<T>(fn: () => T | Promise<T>): Promise<T>
}

type Func<T> = () => T | Promise<T>

export class SequentialRunner implements Runner {
  private lock = Promise.resolve()

  clone(): SequentialRunner {
    return new SequentialRunner()
  }

  run<T>(fn: Func<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.lock = this.lock.then(async () => {
        try {
          resolve(await fn())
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
    fn: Func<unknown>
    resolve: (value: any) => void
    reject: (error: unknown) => void
  }> = []

  constructor(public readonly concurrency: number) {
    if (!(concurrency >= 1)) {
      throw new Error('concurrency must be at least 1')
    }
  }

  clone(): ConcurrentRunner {
    return new ConcurrentRunner(this.concurrency)
  }

  get running() {
    return this._running
  }

  run<T>(fn: Func<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ fn, resolve, reject })
      this.tick()
    })
  }

  private async tick() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      let { fn, reject, resolve } = this.queue.shift()!
      this._running++
      try {
        resolve(await fn())
      } catch (error) {
        reject(error)
      }
      this._running--
    }
  }
}
