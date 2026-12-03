import { resolve } from 'node:path'

import { z } from 'zod'

import { ServiceConfigurationException } from '../src/KnowledgeBases/Application/Exceptions/service-configuration.exception.ts'

function invalidConfiguration(diagnostic: string): never {
  console.error(`[rag-config] ${diagnostic}`)
  throw new ServiceConfigurationException()
}

export interface KnowledgeServiceConfig {
  port: number
  host: string
  databaseUrl: string
  databaseSchema: string
  embeddingTransport: 'local' | 'http'
  embeddingRevision: string
  embeddingCacheDir: string
  embeddingModel: string
  embeddingDimensions: number
  embeddingApiUrl: string
  embeddingApiKey?: string
  chunkingTransport: 'host-cli' | 'http'
  chunkingCliPath: string
  chunkingCliMaxOutputBytes: number
  chunkingModel: string
  chunkingApiUrl: string
  chunkingApiKey?: string
  hostCliUrl?: string
  hostCliSharedSecret?: string
  workerPollMs: number
  gcPollMs: number
  gcRetentionMs: number
  workerLeaseSeconds: number
  externalRequestTimeoutMs: number
  serviceAuthSecret: string
  mcpProjectTokens?: ReadonlyMap<string, string>
}

export const KNOWLEDGE_SERVICE_CONFIG = Symbol('RAG_CONFIG')

export interface KnowledgeDatabaseConfig {
  host: string
  port: number
  database: string
  username: string
  password: string
  databaseUrl: string
  databaseSchema: string
}

const toPostgresConnectionUrl = (
  host: string,
  port: number,
  database: string,
  username: string,
  password: string,
): string => {
  const connectionUrl = new URL('postgres://127.0.0.1/placeholder')
  connectionUrl.hostname = host
  connectionUrl.port = String(port)
  connectionUrl.username = username
  connectionUrl.password = password
  connectionUrl.pathname = `/${database}`

  return connectionUrl.toString()
}

export const hasKnowledgeDatabaseEnv = (env: NodeJS.ProcessEnv = process.env): boolean =>
  Boolean(
    env.DATABASE_HOST?.trim() &&
    env.DATABASE_PORT &&
    env.DATABASE_NAME?.trim() &&
    env.DATABASE_USER?.trim() &&
    env.DATABASE_PASSWORD !== undefined,
  )

export const loadKnowledgeDatabaseConfig = (env: NodeJS.ProcessEnv = process.env): KnowledgeDatabaseConfig => {
  const host = env.DATABASE_HOST?.trim()
  const rawPort = env.DATABASE_PORT
  const port = Number(rawPort)
  const database = env.DATABASE_NAME?.trim()
  const username = env.DATABASE_USER?.trim()
  const password = env.DATABASE_PASSWORD
  const schema = env.DATABASE_SCHEMA?.trim()

  if (
    !host ||
    !database ||
    !username ||
    password === undefined ||
    rawPort === undefined ||
    rawPort.trim() === '' ||
    !/^\d+$/.test(rawPort) ||
    port < 1 ||
    port > 65535
  ) {
    invalidConfiguration(
      'DATABASE_HOST, DATABASE_PORT, DATABASE_NAME, DATABASE_USER and DATABASE_PASSWORD are required',
    )
  }

  if (schema !== undefined && schema !== '' && !/^[a-z_][a-z0-9_]*$/.test(schema)) {
    invalidConfiguration('DATABASE_SCHEMA must be a lowercase PostgreSQL schema identifier')
  }

  return {
    host,
    port,
    database,
    username,
    password,
    databaseUrl: toPostgresConnectionUrl(host, port, database, username, password),
    databaseSchema: schema || 'public',
  }
}

const positiveInteger = (name: string, candidateValue: string | undefined, fallback: number): number => {
  const parsed = candidateValue === undefined || candidateValue === '' ? fallback : Number(candidateValue)

  if (!Number.isSafeInteger(parsed) || parsed <= 0) invalidConfiguration(`${name} must be a positive integer`)

  return parsed
}

const mcpProjectTokensSchema = z.record(z.string().regex(/^[a-z0-9-]+$/), z.string().regex(/^[A-Za-z0-9_-]{43,128}$/))

const loadMcpProjectTokens = (value: string): ReadonlyMap<string, string> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    invalidConfiguration('RAG_MCP_PROJECT_TOKENS must be a JSON object')
  }

  const tokens = mcpProjectTokensSchema.safeParse(parsed)

  if (!tokens.success) invalidConfiguration('RAG_MCP_PROJECT_TOKENS must map project IDs to base64url tokens')

  const entries = Object.entries(tokens.data)

  if (new Set(Object.values(tokens.data)).size !== entries.length) {
    invalidConfiguration('RAG_MCP_PROJECT_TOKENS must contain a distinct token per project')
  }

  return new Map(entries)
}

export const loadKnowledgeServiceConfig = (env: NodeJS.ProcessEnv = process.env): KnowledgeServiceConfig => {
  const { databaseUrl, databaseSchema } = loadKnowledgeDatabaseConfig(env)
  const embeddingTransport = env.RAG_EMBEDDING_TRANSPORT?.trim() || 'local'

  if (embeddingTransport !== 'local' && embeddingTransport !== 'http')
    invalidConfiguration('RAG_EMBEDDING_TRANSPORT must be local or http')

  const embeddingModel = env.RAG_EMBEDDING_MODEL?.trim() || 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
  const embeddingRevision =
    env.RAG_EMBEDDING_REVISION?.trim() ||
    (embeddingModel === 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
      ? '2c4055b12046f11709e9df2c122e59ffbdc2f900'
      : '')

  if (embeddingTransport === 'local' && !embeddingRevision)
    invalidConfiguration('RAG_EMBEDDING_REVISION is required for a custom local model')

  if (
    embeddingTransport === 'local' &&
    (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(embeddingModel) ||
      !/^[a-zA-Z0-9_-]+$/.test(embeddingRevision))
  )
    invalidConfiguration('Local embedding model and revision must identify a cache directory safely')

  const embeddingApiUrl = env.RAG_EMBEDDING_API_URL?.trim() || ''

  if (embeddingTransport === 'http') {
    if (!embeddingApiUrl) invalidConfiguration('RAG_EMBEDDING_API_URL is required')

    let parsedEmbeddingApiUrl: URL
    try {
      parsedEmbeddingApiUrl = new URL(embeddingApiUrl)
    } catch {
      invalidConfiguration('RAG_EMBEDDING_API_URL must be a valid URL')
    }

    if (!['http:', 'https:'].includes(parsedEmbeddingApiUrl.protocol))
      invalidConfiguration('RAG_EMBEDDING_API_URL must use HTTP or HTTPS')
  }

  const chunkingTransport = env.RAG_CHUNKING_TRANSPORT?.trim() || 'host-cli'

  if (chunkingTransport !== 'host-cli' && chunkingTransport !== 'http')
    invalidConfiguration('RAG_CHUNKING_TRANSPORT must be host-cli or http')

  const chunkingApiUrl = env.RAG_CHUNKING_API_URL?.trim() || ''

  if (chunkingTransport === 'http') {
    if (!chunkingApiUrl) invalidConfiguration('RAG_CHUNKING_API_URL is required')

    let parsedChunkingApiUrl: URL
    try {
      parsedChunkingApiUrl = new URL(chunkingApiUrl)
    } catch {
      invalidConfiguration('RAG_CHUNKING_API_URL must be a valid URL')
    }

    if (!['http:', 'https:'].includes(parsedChunkingApiUrl.protocol)) {
      invalidConfiguration('RAG_CHUNKING_API_URL must use HTTP or HTTPS')
    }
  }

  const hostCliUrl = env.RAG_HOST_CLI_URL?.trim() || ''
  const hostCliSharedSecret = env.RAG_HOST_CLI_SHARED_SECRET?.trim() || ''

  if (chunkingTransport === 'host-cli' && hostCliUrl) {
    let parsedHostCliUrl: URL
    try {
      parsedHostCliUrl = new URL(hostCliUrl)
    } catch {
      invalidConfiguration('RAG_HOST_CLI_URL must be a valid URL')
    }

    if (!['http:', 'https:'].includes(parsedHostCliUrl.protocol))
      invalidConfiguration('RAG_HOST_CLI_URL must use HTTP or HTTPS')

    if (hostCliSharedSecret.length < 32)
      invalidConfiguration(
        'RAG_HOST_CLI_SHARED_SECRET must contain at least 32 characters when RAG_HOST_CLI_URL is set',
      )
  }

  const serviceAuthSecret = env.RAG_SERVICE_AUTH_SECRET?.trim() ?? ''

  if (serviceAuthSecret.length < 32) {
    invalidConfiguration('RAG_SERVICE_AUTH_SECRET must contain at least 32 characters')
  }

  const host = env.RAG_BIND_ADDRESS?.trim() ?? ''

  if (!host) invalidConfiguration('RAG_BIND_ADDRESS is required')

  return {
    port: positiveInteger('PORT', env.PORT, 30700),
    host,
    databaseUrl,
    databaseSchema,
    embeddingTransport,
    embeddingModel,
    embeddingRevision,
    embeddingCacheDir: resolve(env.RAG_EMBEDDING_CACHE_DIR?.trim() || '.cache/embeddings'),
    embeddingDimensions: positiveInteger('RAG_EMBEDDING_DIMENSIONS', env.RAG_EMBEDDING_DIMENSIONS, 384),
    embeddingApiUrl,
    ...(env.RAG_EMBEDDING_API_KEY ? { embeddingApiKey: env.RAG_EMBEDDING_API_KEY } : {}),
    chunkingTransport,
    chunkingCliPath: env.RAG_CHUNKING_CLI_PATH?.trim() || env.CODEX_CLI_PATH?.trim() || 'codex',
    chunkingCliMaxOutputBytes: positiveInteger(
      'RAG_CHUNKING_CLI_MAX_OUTPUT_BYTES',
      env.RAG_CHUNKING_CLI_MAX_OUTPUT_BYTES,
      4194304,
    ),
    chunkingModel: env.RAG_CHUNKING_MODEL?.trim() || 'gpt-6.1-sol',
    chunkingApiUrl,
    ...(env.RAG_CHUNKING_API_KEY ? { chunkingApiKey: env.RAG_CHUNKING_API_KEY } : {}),
    hostCliUrl,
    ...(hostCliSharedSecret ? { hostCliSharedSecret } : {}),
    workerPollMs: positiveInteger('RAG_WORKER_POLL_MS', env.RAG_WORKER_POLL_MS, 1500),
    gcPollMs: positiveInteger('RAG_GC_POLL_MS', env.RAG_GC_POLL_MS, 60000),
    gcRetentionMs: positiveInteger('RAG_GC_RETENTION_MS', env.RAG_GC_RETENTION_MS, 86400000),
    workerLeaseSeconds: positiveInteger('RAG_JOB_LEASE_SECONDS', env.RAG_JOB_LEASE_SECONDS, 300),
    externalRequestTimeoutMs: positiveInteger(
      'RAG_EXTERNAL_REQUEST_TIMEOUT_MS',
      env.RAG_EXTERNAL_REQUEST_TIMEOUT_MS,
      30000,
    ),
    serviceAuthSecret,
    ...(env.RAG_MCP_PROJECT_TOKENS?.trim()
      ? { mcpProjectTokens: loadMcpProjectTokens(env.RAG_MCP_PROJECT_TOKENS) }
      : {}),
  }
}
