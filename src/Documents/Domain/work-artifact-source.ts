export const isWorkArtifactSource = (source: { sourceKey: string; sourcePath: string }): boolean =>
  [source.sourceKey, source.sourcePath].some((path) =>
    /-bundle|(?:^|\/)(?:previous-evidence|qa-evidence|twhg\/work)(?:\/|$)/iu.test(path.replaceAll('\\', '/')),
  )
