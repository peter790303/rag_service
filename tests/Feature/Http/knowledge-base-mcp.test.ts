import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import 'reflect-metadata'

import { KNOWLEDGE_SERVICE_CONFIG } from '../../../config/knowledge-service.config.ts'
import { RetrieveKnowledgeBaseContentQueryHandler } from '../../../src/KnowledgeBases/Application/Queries/retrieve-knowledge-base-content.query.handler.ts'
import type { RetrieveKnowledgeBaseContentQuery } from '../../../src/KnowledgeBases/Application/Queries/retrieve-knowledge-base-content.query.ts'
import { KnowledgeBaseMcpController } from '../../../src/KnowledgeBases/Interfaces/Nest/Controllers/knowledge-base-mcp.controller.ts'
import { createGlobalValidationPipe } from '../../../src/Shared/Interfaces/Nest/Pipes/create-global-validation-pipe.ts'

const projectToken = 'a'.repeat(43)
const otherToken = 'b'.repeat(43)
const requests: RetrieveKnowledgeBaseContentQuery[] = []
const projectTokens = new Map([
  ['docs', projectToken],
  ['other', otherToken],
])

@Module({
  controllers: [KnowledgeBaseMcpController],
  providers: [
    { provide: KNOWLEDGE_SERVICE_CONFIG, useValue: { mcpProjectTokens: projectTokens } },
    {
      provide: RetrieveKnowledgeBaseContentQueryHandler,
      useValue: {
        execute: (query: RetrieveKnowledgeBaseContentQuery) => {
          requests.push(query)

          return Promise.resolve(null)
        },
      },
    },
  ],
})
class KnowledgeBaseMcpFixtureModule {}

test('native MCP discovers and calls the read-only tool within its authenticated project', async () => {
  const app = await NestFactory.create(KnowledgeBaseMcpFixtureModule, { logger: false })
  app.useGlobalPipes(createGlobalValidationPipe())
  await app.listen(0, '127.0.0.1')
  const base = await app.getUrl()
  const endpoint = new URL('/mcp/docs', base)
  const requestInit = { headers: { Authorization: `Bearer ${projectToken}` } }
  const client = new Client({ name: 'rag-service-test', version: '1.0.0' })
  try {
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401)
    assert.equal((await fetch(new URL('/mcp/other', base), { ...requestInit, method: 'POST' })).status, 401)
    assert.equal(
      (await fetch(endpoint, { method: 'POST', headers: { ...requestInit.headers, Origin: 'https://example.test' } }))
        .status,
      403,
    )
    assert.equal((await fetch(endpoint, requestInit)).status, 405)

    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit }))
    const { tools } = await client.listTools()
    assert.deepEqual(
      tools.map(({ name }) => name),
      ['knowledge_search'],
    )
    assert.equal(tools[0]?.annotations?.readOnlyHint, true)

    const refused = await client.callTool({
      name: 'knowledge_search',
      arguments: { query: 'guide', projectId: 'other' },
    })
    assert.equal(refused.isError, true)
    assert.equal(requests.length, 0)

    const found = await client.callTool({
      name: 'knowledge_search',
      arguments: { query: ' guide ', documentReference: 'README.md' },
    })
    assert.equal(found.isError, undefined)
    assert.deepEqual(requests, [{ projectId: 'docs', queryText: 'guide', topK: 10, documentReference: 'README.md' }])
    const content = found.content
    assert.ok(Array.isArray(content))
    const item = content[0]
    assert.equal(item?.type, 'text')
    assert.equal(JSON.parse(item.text).returnedHits, 0)
  } finally {
    await client.close()
    await app.close()
  }
})
