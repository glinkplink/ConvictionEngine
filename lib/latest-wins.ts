/** Monotonic request generation for async operations that must not be superseded by stale responses. */
export function createLatestWinsGate() {
  let latestId = 0;

  return {
    begin(): number {
      latestId += 1;
      return latestId;
    },
    isLatest(id: number): boolean {
      return id === latestId;
    },
    getLatest(): number {
      return latestId;
    },
  };
}

export type LatestWinsGate = ReturnType<typeof createLatestWinsGate>;
