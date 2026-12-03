import type { KnowledgeBase } from '../../../Domain/Entities/knowledge-base.ts'

export class KnowledgeSearchResource {
  static fromRetrieval(
    projectId: string,
    query: string,
    topK: number,
    documentReference: string | undefined,
    knowledgeBase: KnowledgeBase | null,
  ) {
    const matches = knowledgeBase?.retrieval?.matches ?? []
    const fullDocuments = knowledgeBase?.retrieval?.requiredDocuments ?? []
    const hits = matches.slice(0, topK).map((match, index) => ({
      rank: index + 1,
      source: match.document.sourcePath,
      title: match.revision.title,
      heading: match.chunk.headingPath.at(-1) ?? null,
      startLine: match.chunk.blockStart + 1,
      endLine: match.chunk.blockEnd,
      score: match.score,
      isMandatoryContext: match.isMandatoryContext,
      content: match.chunk.content,
    }))
    const fullContentDocumentPaths = fullDocuments.map(({ document, revision }) => ({
      source: document.sourcePath,
      title: revision.title,
    }))
    const selectedDocument = fullDocuments.find(({ document }) => document.sourcePath === documentReference)

    return {
      projectId,
      query,
      topK,
      returnedHits: hits.length,
      totalMatchesInResponse: matches.length,
      truncated: matches.length > topK,
      hits,
      fullContentDocumentPaths,
      ...(selectedDocument ? { documentContent: selectedDocument.revision.content } : {}),
    }
  }
}
