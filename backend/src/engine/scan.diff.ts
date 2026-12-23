export type FindingSeverity = "low" | "medium" | "high" | "critical";

export interface DiffableFinding {
  findingType: string;
  controlCode: string;
  severity: FindingSeverity;
  title: string;
}

export interface ScanDiffResult {
  diffFromScanId: string | null;
  scoreDelta: number;
  newFindings: DiffableFinding[];
  resolvedFindings: DiffableFinding[];
  unchangedCount: number;
}

export function computeScanDiff(
  current: { score: number; findings: DiffableFinding[] },
  previous: { id: string; score: number; findings: DiffableFinding[] } | null
): ScanDiffResult {
  if (previous === null) {
    return {
      diffFromScanId: null,
      scoreDelta: 0,
      newFindings: [...current.findings],
      resolvedFindings: [],
      unchangedCount: 0,
    };
  }

  const prevByType = new Map<string, DiffableFinding>();
  for (const finding of previous.findings) {
    prevByType.set(finding.findingType, finding);
  }

  const currByType = new Map<string, DiffableFinding>();
  for (const finding of current.findings) {
    currByType.set(finding.findingType, finding);
  }

  const newFindings: DiffableFinding[] = [];
  let unchangedCount = 0;
  for (const [findingType, finding] of currByType) {
    if (prevByType.has(findingType)) {
      unchangedCount += 1;
    } else {
      newFindings.push(finding);
    }
  }

  const resolvedFindings: DiffableFinding[] = [];
  for (const [findingType, finding] of prevByType) {
    if (!currByType.has(findingType)) {
      resolvedFindings.push(finding);
    }
  }

  return {
    diffFromScanId: previous.id,
    scoreDelta: current.score - previous.score,
    newFindings,
    resolvedFindings,
    unchangedCount,
  };
}
