import { setTimeout as delay } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'

import { readLocalEmbeddingWorkerResult } from './Adapters/local-embedding-worker-protocol.adapter.ts'
import { LocalEmbeddingExecutionException } from './Exceptions/local-embedding-execution.exception.ts'
import { LocalEmbeddingRequestAbortedException } from './Exceptions/local-embedding-request-aborted.exception.ts'
import { LocalEmbeddingRequestTimedOutException } from './Exceptions/local-embedding-request-timed-out.exception.ts'
import { acquireLocalEmbeddingCapacity } from './local-embedding-capacity.ts'

export interface LocalEmbeddingRequest {
  model: string
  revision: string
  cacheDir: string
  texts: string[]
}

export class LocalEmbeddingExecution {
  private readonly shutdown = new AbortController()

  private worker: Worker | undefined

  private key?: string

  private retiring: Promise<unknown> = Promise.resolve()

  private retryAt = 0

  private failures = 0

  async close(): Promise<void> {
    this.shutdown.abort()
    // Active inference is terminated by its abort listener. Let an idle model dispose normally.
    const idle = this.worker

    if (idle) {
      this.worker = undefined
      this.retiring = new Promise<void>((resolve) => {
        const fallback = setTimeout(() => void idle.terminate(), 1000)
        idle.once('exit', () => {
          clearTimeout(fallback)
          resolve()
        })
        idle.postMessage(null)
      })
    }

    await this.retiring
  }

  async execute(
    request: LocalEmbeddingRequest,
    timeoutMs: number,
    signal?: AbortSignal,
    workerUrl = new URL('./local-embedding.worker.js', import.meta.url),
  ): Promise<unknown> {
    const deadline = performance.now() + timeoutMs
    const cancellation = AbortSignal.any(signal ? [signal, this.shutdown.signal] : [this.shutdown.signal])
    const release = await acquireLocalEmbeddingCapacity(timeoutMs, cancellation)
    try {
      const key = JSON.stringify([workerUrl.href, request.model, request.revision, request.cacheDir])

      if (this.worker && this.key !== key) this.retire()

      // A different configuration or an idle crash can leave the previous thread exiting.
      const waitController = new AbortController()
      const interrupted = AbortSignal.any([cancellation, waitController.signal])
      try {
        await Promise.race([
          this.retiring,
          delay(Math.max(0, deadline - performance.now()), undefined, { signal: interrupted }).then(() => {
            throw new LocalEmbeddingRequestTimedOutException()
          }),
        ])
      } catch (cause) {
        if (cancellation.aborted) throw new LocalEmbeddingRequestAbortedException()

        throw cause
      } finally {
        waitController.abort()
      }
      const wait = this.retryAt - performance.now()

      if (wait > 0 && !cancellation.aborted) {
        const budget = deadline - performance.now()
        try {
          await delay(Math.min(wait, Math.max(0, budget)), undefined, { signal: cancellation })
        } catch {
          throw new LocalEmbeddingRequestAbortedException()
        }

        if (wait >= budget) throw new LocalEmbeddingRequestTimedOutException()
      }

      if (cancellation.aborted) throw new LocalEmbeddingRequestAbortedException()

      const remaining = deadline - performance.now()

      if (remaining <= 0) throw new LocalEmbeddingRequestTimedOutException()

      const worker = this.worker ?? this.start(request, workerUrl, key)

      return await this.infer(worker, request.texts, remaining, cancellation)
    } finally {
      // A stuck native call can delay termination. Keep its capacity reserved without delaying cancellation.
      void this.retiring.then(release, release)
    }
  }

  private backoff(): void {
    this.retryAt = performance.now() + Math.min(5000, 100 * 2 ** this.failures)
    this.failures = Math.min(6, this.failures + 1)
  }

  private retire(): void {
    if (!this.worker) return

    this.retiring = this.worker.terminate()
    this.worker = undefined
  }

  private start(request: LocalEmbeddingRequest, url: URL, key: string): Worker {
    try {
      const worker = new Worker(url, {
        workerData: { model: request.model, revision: request.revision, cacheDir: request.cacheDir },
        execArgv: [],
        env: { ...process.env, NODE_OPTIONS: undefined },
      })
      this.key = key
      this.worker = worker
      const failed = (): void => {
        if (this.worker !== worker) return

        this.backoff()
        this.retire()
      }
      worker.once('error', failed)
      worker.once('exit', failed)

      return worker
    } catch (cause) {
      this.backoff()
      throw new LocalEmbeddingExecutionException({ cause })
    }
  }

  private async infer(worker: Worker, texts: string[], timeoutMs: number, signal: AbortSignal): Promise<unknown> {
    worker.ref()
    let timer: NodeJS.Timeout
    let onAbort: () => void
    let onError: (cause: Error) => void
    let onExit: (code: number) => void
    let onMessage: (message: unknown) => void
    try {
      const message = await new Promise<unknown>((resolve, reject) => {
        const cancel = (error: Error): void => {
          this.backoff()
          this.retire()
          reject(error)
        }
        onAbort = () => cancel(new LocalEmbeddingRequestAbortedException())
        onError = (cause) => reject(new LocalEmbeddingExecutionException({ cause }))
        onExit = (code) => reject(new LocalEmbeddingExecutionException({ cause: { exitCode: code } }))
        onMessage = resolve
        timer = setTimeout(() => cancel(new LocalEmbeddingRequestTimedOutException()), timeoutMs)
        signal.addEventListener('abort', onAbort, { once: true })
        worker.once('error', onError)
        worker.once('exit', onExit)
        worker.once('message', onMessage)
        worker.postMessage(texts)
      })

      if (typeof message === 'object' && message !== null && 'initializationFailed' in message) {
        this.backoff()
        this.retire()
      }

      const vectors = readLocalEmbeddingWorkerResult(message)
      this.failures = 0

      return vectors
    } finally {
      clearTimeout(timer!)
      signal.removeEventListener('abort', onAbort!)
      worker.off('error', onError!)
      worker.off('exit', onExit!)
      worker.off('message', onMessage!)
      worker.unref()
    }
  }
}
