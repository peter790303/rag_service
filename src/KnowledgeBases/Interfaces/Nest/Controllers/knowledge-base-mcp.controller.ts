import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { All, Body, Controller, Inject, Param, Req, Res } from '@nestjs/common'

import {
  KNOWLEDGE_SERVICE_CONFIG,
  type KnowledgeServiceConfig,
} from '../../../../../config/knowledge-service.config.ts'
import { RetrieveKnowledgeBaseContentQueryHandler } from '../../../Application/Queries/retrieve-knowledge-base-content.query.handler.ts'
import { createKnowledgeBaseMcpServer } from '../Mcp/knowledge-base-mcp.server.ts'

@Controller('mcp')
export class KnowledgeBaseMcpController {
  constructor(
    @Inject(KNOWLEDGE_SERVICE_CONFIG) private readonly config: KnowledgeServiceConfig,
    private readonly retrieveKnowledgeBaseContent: RetrieveKnowledgeBaseContentQueryHandler,
  ) {}

  @All(':projectId')
  async handle(
    @Param('projectId') projectId: string,
    @Req() request: IncomingMessage,
    @Res() response: ServerResponse,
    @Body() body: unknown,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store')

    if (!this.config.mcpProjectTokens?.size) {
      response.writeHead(404).end()

      return
    }

    if (request.headers.origin !== undefined) {
      response.writeHead(403).end()

      return
    }

    const token = this.config.mcpProjectTokens.get(projectId)
    const provided = Buffer.from(request.headers.authorization ?? '')
    const expected = token ? Buffer.from(`Bearer ${token}`) : null

    if (!expected || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer realm="rag_service"' }).end()

      return
    }

    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' }).end()

      return
    }

    const server = createKnowledgeBaseMcpServer(projectId, this.retrieveKnowledgeBaseContent)
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true })
    try {
      await server.connect(transport)
      await transport.handleRequest(request, response, body)
    } finally {
      await server.close()
    }
  }
}
