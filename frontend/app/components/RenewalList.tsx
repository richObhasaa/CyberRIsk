import type { NeedsFreshEvidenceEntry } from "../lib/apiClient";

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
}

export default function RenewalList({
  entries,
}: {
  entries: NeedsFreshEvidenceEntry[];
}) {
  return (
    <ul className="space-y-2">
      {entries.map((e) => (
        <li
          key={`${e.reason}:${e.evidence_id}`}
          className="rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-white break-words min-w-0">
              {e.title}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                e.reason === "expired"
                  ? "border-orange-500/40 bg-orange-500/15 text-orange-300"
                  : "border-red-500/40 bg-red-500/15 text-red-300"
              }`}
            >
              {e.reason === "expired"
                ? `Expired ${dateOnly(e.expires_at)}`
                : `Rejected by auditor (expiry ${dateOnly(e.expires_at)})`}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-gray-400">Needed for:</span>
            {e.controls.map((c) => (
              <span
                key={c.id}
                title={c.title}
                className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-gray-300"
              >
                {c.code}
              </span>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
