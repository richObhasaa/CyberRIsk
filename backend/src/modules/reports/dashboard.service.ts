import { selectAllPages } from "../../db/paginate";
import { supabaseAdmin } from "../../db/supabase";

type PoamPriority = "critical" | "high" | "medium" | "low";

const PRIORITIES: PoamPriority[] = ["critical", "high", "medium", "low"];
const ACTIVE_POAM_STATUSES = ["open", "in_progress", "pending_reverify"];
const ACTIVE_ASSESSMENT_STATUSES = ["draft", "submitted", "revision_required"];
const RECENT_SCANS = 5;
const SCAN_LOOKUP_BATCH = 20;

async function countRows(
  query: PromiseLike<{ count: number | null; error: unknown }>
): Promise<number> {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

const head = { count: "exact", head: true } as const;

const assessmentCount = (orgId: string, statuses: string[]) =>
  countRows(
    supabaseAdmin
      .from("assessments")
      .select("id", head)
      .eq("organization_id", orgId)
      .in("status", statuses)
  );

const poamCount = (orgId: string, priority?: PoamPriority, dueBefore?: string) => {
  let query = supabaseAdmin
    .from("poam_items")
    .select("id", head)
    .eq("organization_id", orgId)
    .in("status", ACTIVE_POAM_STATUSES);
  if (priority) query = query.eq("priority", priority);
  if (dueBefore) query = query.lt("due_date", dueBefore);
  return countRows(query);
};

async function latestScoreFor(orgId: string, assetId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin
    .from("asset_scans")
    .select("score")
    .eq("organization_id", orgId)
    .eq("asset_id", assetId)
    .order("scanned_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? Number((data as { score: unknown }).score) : null;
}

async function latestScanStats(orgId: string, assetIds: string[]) {
  const scores: number[] = [];
  for (let i = 0; i < assetIds.length; i += SCAN_LOOKUP_BATCH) {
    const batch = assetIds.slice(i, i + SCAN_LOOKUP_BATCH);
    const results = await Promise.all(batch.map((id) => latestScoreFor(orgId, id)));
    for (const score of results) if (score !== null && Number.isFinite(score)) scores.push(score);
  }
  const average =
    scores.length > 0
      ? Number((scores.reduce((sum, s) => sum + s, 0) / scores.length).toFixed(2))
      : null;
  return { assetsWithScan: scores.length, latestAverageScore: average };
}

async function recentScans(orgId: string) {
  const { data, error } = await supabaseAdmin
    .from("asset_scans")
    .select("id, asset_id, score, scan_profile, scanned_at")
    .eq("organization_id", orgId)
    .order("scanned_at", { ascending: false })
    .limit(RECENT_SCANS);
  if (error) throw error;
  const scans = (data ?? []) as Array<{
    id: string;
    asset_id: string | null;
    score: number;
    scan_profile: string;
    scanned_at: string;
  }>;

  const assetIds = Array.from(
    new Set(scans.map((s) => s.asset_id).filter((id): id is string => id !== null))
  );
  const names = new Map<string, string>();
  if (assetIds.length > 0) {
    const { data: assetRows, error: assetError } = await supabaseAdmin
      .from("organization_assets")
      .select("id, name")
      .eq("organization_id", orgId)
      .in("id", assetIds);
    if (assetError) throw assetError;
    for (const a of (assetRows ?? []) as Array<{ id: string; name: string }>) names.set(a.id, a.name);
  }
  return scans.map((s) => ({
    ...s,
    asset_name: s.asset_id ? (names.get(s.asset_id) ?? null) : null,
  }));
}

export async function getOrgDashboard(orgId: string) {
  const today = new Date().toISOString().slice(0, 10);

  const activeAssets = await selectAllPages<{ id: string }>((from, to) =>
    supabaseAdmin
      .from("organization_assets")
      .select("id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("id")
      .range(from, to)
  );

  const [scanStats, recent, active, finalized, pending, overdue, ...byPriority] = await Promise.all([
    latestScanStats(orgId, activeAssets.map((a) => a.id)),
    recentScans(orgId),
    assessmentCount(orgId, ACTIVE_ASSESSMENT_STATUSES),
    assessmentCount(orgId, ["finalized"]),
    assessmentCount(orgId, ["submitted"]),
    poamCount(orgId, undefined, today),
    ...PRIORITIES.map((priority) => poamCount(orgId, priority)),
  ]);

  return {
    assets: { active: activeAssets.length },
    scans: { ...scanStats, recent },
    assessments: { active, finalized },
    pendingAuditorReviews: pending,
    poam: {
      openByPriority: Object.fromEntries(PRIORITIES.map((p, i) => [p, byPriority[i]])) as Record<
        PoamPriority,
        number
      >,
      overdue,
    },
  };
}
