import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Logger } from '@nestjs/common'
import { z } from 'zod'

import { KnowledgeIndexPendingException } from '../../../../DocumentIndexes/Domain/Exceptions/knowledge-index-pending.exception.ts'
import { KnowledgeEmbeddingUnavailableException } from '../../../Application/Exceptions/knowledge-embedding-unavailable.exception.ts'
import type { RetrieveKnowledgeBaseContentQueryHandler } from '../../../Application/Queries/retrieve-knowledge-base-content.query.handler.ts'
import { KnowledgeRetrievalIncompleteException } from '../../../Domain/Exceptions/knowledge-retrieval-incomplete.exception.ts'
import { KnowledgeSearchResource } from '../Resources/knowledge-search.resource.ts'

const logger = new Logger('KnowledgeBaseMcp')
const searchInput = z.strictObject({
  query: z.string().trim().min(1).describe('Question or search terms.'),
  topK: z.number().int().min(1).max(50).default(10).describe('Maximum number of hits.'),
  documentReference: z.string().trim().min(1).optional().describe('Exact source path from a previous result.'),
})

export const createKnowledgeBaseMcpServer = (
  projectId: string,
  retrieveKnowledgeBaseContent: Pick<RetrieveKnowledgeBaseContentQueryHandler, 'execute'>,
): McpServer => {
  const server = new McpServer({ name: 'rag_service', version: '0.1.0' })

  server.registerTool(
    'knowledge_search',
    {
      description: `Search the ${projectId} project knowledge base. The endpoint fixes the project scope.`,
      inputSchema: searchInput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query, topK, documentReference }) => {
      try {
        const knowledgeBase = await retrieveKnowledgeBaseContent.execute({
          projectId,
          queryText: query,
          topK,
          ...(documentReference === undefined ? {} : { documentReference }),
        })
        const result = KnowledgeSearchResource.fromRetrieval(projectId, query, topK, documentReference, knowledgeBase)

        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
      } catch (error) {
        if (
          error instanceof KnowledgeEmbeddingUnavailableException ||
          error instanceof KnowledgeIndexPendingException ||
          error instanceof KnowledgeRetrievalIncompleteException
        ) {
          return { isError: true, content: [{ type: 'text', text: `${error.code}: ${error.message}` }] }
        }

        logger.error('Knowledge search failed')

        return { isError: true, content: [{ type: 'text', text: 'Knowledge search failed.' }] }
      }
    },
  )

  return server
}
