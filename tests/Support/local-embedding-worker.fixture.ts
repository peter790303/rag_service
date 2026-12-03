import { parentPort, threadId } from 'node:worker_threads'

import { serializeLocalEmbeddingFailure } from '../../src/Shared/Infrastructure/External/Embedding/Adapters/local-embedding-worker-protocol.adapter.ts'
import { LocalEmbeddingSpecialTokensUnsupportedException } from '../../src/Shared/Infrastructure/External/Embedding/Exceptions/local-embedding-special-tokens-unsupported.exception.ts'
import { LocalEmbeddingTokenWindowCapacityException } from '../../src/Shared/Infrastructure/External/Embedding/Exceptions/local-embedding-token-window-capacity.exception.ts'
import { LocalEmbeddingTokenizerUnsupportedException } from '../../src/Shared/Infrastructure/External/Embedding/Exceptions/local-embedding-tokenizer-unsupported.exception.ts'
import { LocalEmbeddingVectorMagnitudeException } from '../../src/Shared/Infrastructure/External/Embedding/Exceptions/local-embedding-vector-magnitude.exception.ts'
import { LocalEmbeddingWindowVectorsException } from '../../src/Shared/Infrastructure/External/Embedding/Exceptions/local-embedding-window-vectors.exception.ts'

const validationExceptions = [
  LocalEmbeddingTokenWindowCapacityException,
  LocalEmbeddingWindowVectorsException,
  LocalEmbeddingVectorMagnitudeException,
  LocalEmbeddingTokenizerUnsupportedException,
  LocalEmbeddingSpecialTokensUnsupportedException,
]
parentPort?.on('message', (texts: string[] | null) => {
  if (!texts) {
    parentPort?.close()

    return
  }

  const exceptionType = validationExceptions.find((candidate) => new candidate().code === texts[0])

  if (texts[0] === 'identity') parentPort?.postMessage({ vectors: [threadId] })
  else if (texts[0] === 'stall') setInterval(() => {}, 1000)
  else if (texts[0] === 'exit') process.exit(1)
  else if (texts[0] === 'failure')
    parentPort?.postMessage(serializeLocalEmbeddingFailure(new TypeError('Inference failed')))
  else if (texts[0] === 'crash') throw new TypeError('Native worker crashed')
  else if (exceptionType) parentPort?.postMessage(serializeLocalEmbeddingFailure(new exceptionType()))
  else parentPort?.postMessage({ vectors: [[1, 0]] })
})
