export interface SummaryDomain {
  code: string;
  name: string;
  avgEffective: number | null;
  avgTarget: number | null;
  gap: number | null;
}

export interface SummaryFinding {
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  assetName: string;
}

export interface ExecutiveSummaryInput {
  riskTier: string | null;
  overallMaturity: number | null;
  overallResidualRisk: number | null;
  domains: SummaryDomain[];
  openFindings: SummaryFinding[];
  overrideCount: number;
  conflictCount: number;
}

const MAX_DOMAINS = 3;
const MAX_FINDINGS = 3;

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function fmt(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(2);
}

function overallSentence(input: ExecutiveSummaryInput): string {
  if (input.overallMaturity === null || input.overallResidualRisk === null || !input.riskTier) {
    return "Overall maturity and residual risk could not be determined because no controls were scored.";
  }
  return `Overall maturity is ${fmt(input.overallMaturity)} out of 5 with a ${input.riskTier} residual risk tier (average residual score ${fmt(input.overallResidualRisk)}).`;
}

function gapSentence(domains: SummaryDomain[]): string {
  const gaps = domains
    .filter((d) => d.gap !== null && d.gap > 0)
    .sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0) || a.code.localeCompare(b.code));
  if (gaps.length === 0) return "No domain is below its target maturity.";
  const top = gaps.slice(0, MAX_DOMAINS);
  const listed = top
    .map((d) => `${d.name} (${d.code}) is ${fmt(d.gap)} below target (${fmt(d.avgEffective)} of ${fmt(d.avgTarget)})`)
    .join("; ");
  const head = `${gaps.length} ${plural(gaps.length, "domain is", "domains are")} below ${plural(gaps.length, "its", "their")} target maturity.`;
  return `${head} The largest ${plural(top.length, "gap", `${top.length} gaps`)}: ${listed}.`;
}

function findingSentence(findings: SummaryFinding[]): string {
  const serious = findings.filter((f) => f.severity === "critical" || f.severity === "high");
  if (serious.length === 0) return "There are no open high or critical scan findings.";
  const critical = serious.filter((f) => f.severity === "critical").length;
  const high = serious.length - critical;
  const top = [...serious]
    .sort(
      (a, b) =>
        Number(b.severity === "critical") - Number(a.severity === "critical") ||
        a.title.localeCompare(b.title) ||
        a.assetName.localeCompare(b.assetName)
    )
    .slice(0, MAX_FINDINGS)
    .map((f) => `${f.title} (${f.assetName})`)
    .join("; ");
  return `There ${plural(serious.length, "is", "are")} ${serious.length} open high or critical scan ${plural(serious.length, "finding", "findings")} (${critical} critical, ${high} high), including: ${top}.`;
}

function reviewSentence(overrides: number, conflicts: number): string {
  const parts: string[] = [];
  if (overrides > 0) {
    parts.push(`${overrides} ${plural(overrides, "control was", "controls were")} overridden by the auditor`);
  }
  if (conflicts > 0) {
    parts.push(
      `${conflicts} ${plural(conflicts, "control has", "controls have")} an evidence conflict between the claimed maturity and scan results`
    );
  }
  return parts.length === 0
    ? "No auditor overrides or evidence conflicts were recorded."
    : `${parts.join("; ")}.`;
}

export function buildExecutiveSummary(input: ExecutiveSummaryInput): string {
  return [
    overallSentence(input),
    gapSentence(input.domains),
    findingSentence(input.openFindings),
    reviewSentence(input.overrideCount, input.conflictCount),
  ].join(" ");
}
