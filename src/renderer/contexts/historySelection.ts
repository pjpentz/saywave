export interface HistorySelectionRequestTracker {
  begin: (id: string) => number
  isCurrent: (requestGeneration: number) => boolean
  latestRequestedId: () => string | null
  invalidate: () => void
}

export const createHistorySelectionRequestTracker = (): HistorySelectionRequestTracker => {
  let generation = 0
  let requestedId: string | null = null

  return {
    begin: (id) => {
      generation += 1
      requestedId = id
      return generation
    },
    isCurrent: (requestGeneration) => requestGeneration === generation,
    latestRequestedId: () => requestedId,
    invalidate: () => {
      generation += 1
      requestedId = null
    }
  }
}
