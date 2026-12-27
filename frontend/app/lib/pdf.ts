"use client";

import type { jsPDF } from "jspdf";
import type {
  AssessmentReport,
  AssessmentDomainResult,
  PoamItem,
} from "./apiClient";
import { MATURITY_SCALE_MAX, auditorNotes, fmtNum, toNum } from "./reportUi";
import {
  POAM_PRIORITY_LABEL,
  POAM_STATUS_LABEL,
  isOverdue,
  todayUtc,
} from "./poamUi";

export interface ReportPdfOptions {
  organizationName: string;
  ownerLabel: (userId: string | null) => string;
  generatedAt?: Date;
}

type Rgb = [number, number, number];

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = PAGE_H - 18;
const MAX_TEXT_CHARS = 1200;
const MAX_CELL_LINES = 9;

const INK: Rgb = [17, 24, 39];
const MUTED: Rgb = [107, 114, 128];
const BODY: Rgb = [55, 65, 81];
const RULE: Rgb = [209, 213, 219];
const BRAND: Rgb = [91, 70, 168];

const TIER_COLOR: Record<string, Rgb> = {
  LOW: [22, 163, 74],
  MEDIUM: [202, 138, 4],
  HIGH: [234, 88, 12],
  CRITICAL: [220, 38, 38],
};

// Code points outside Latin-1 that have a plain equivalent
const PUNCTUATION_MAP = new Map<number, string>([
  [0x2018, "'"],
  [0x2019, "'"],
  [0x201a, ","],
  [0x201c, "\""],
  [0x201d, "\""],
  [0x201e, "\""],
  [0x2010, "-"],
  [0x2011, "-"],
  [0x2012, "-"],
  [0x2013, "-"],
  [0x2014, "-"],
  [0x2015, "-"],
  [0x2026, "..."],
  [0x2022, "-"],
  [0x00a0, " "],
  [0x2002, " "],
  [0x2003, " "],
  [0x2009, " "],
  [0x202f, " "],
  [0x0141, "L"],
  [0x0142, "l"],
  [0x0110, "D"],
  [0x0111, "d"],
  [0x0131, "i"],
  [0x20ac, "EUR"],
  [0x2122, "(TM)"],
]);

/**
 * The built-in PDF fonts only draw Latin-1. Anything else is mapped to a plain
 * equivalent or "?" so the file never contains garbled glyphs.
 */
export function pdfSafe(input: string): string {
  let out = "";
  let lastWasPlaceholder = false;
  for (const ch of input.normalize("NFC")) {
    const code = ch.codePointAt(0) ?? 0;
    let piece: string | null = null;

    if (code === 10) piece = "\n";
    else if (code === 9) piece = " ";
    else if (code < 32 || code === 127) piece = "";
    else if (code <= 126) piece = ch;
    else if (code === 0xad) piece = "";
    else if (code >= 0xa1 && code <= 0xff) piece = ch;
    else if (
      (code >= 0x200b && code <= 0x200f) ||
      code === 0xfe0f ||
      code === 0x2060 ||
      code === 0xfeff
    ) {
      piece = "";
    } else if (PUNCTUATION_MAP.has(code)) piece = PUNCTUATION_MAP.get(code) ?? "";
    else {
      const base = stripMarks(ch.normalize("NFD"));
      piece = /^[\x20-\x7e]+$/.test(base) ? base : null;
    }

    if (piece === null) {
      if (!lastWasPlaceholder) out += "?";
      lastWasPlaceholder = true;
    } else {
      out += piece;
      if (piece !== "") lastWasPlaceholder = false;
    }
  }
  return out;
}

function stripMarks(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x300 || code > 0x36f) out += ch;
  }
  return out;
}

function clip(text: string): string {
  const safe = pdfSafe(text);
  return safe.length > MAX_TEXT_CHARS
    ? `${safe.slice(0, MAX_TEXT_CHARS)}...`
    : safe;
}

function slug(text: string): string {
  const s = pdfSafe(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || "report";
}

interface Column<T> {
  header: string;
  width: number;
  get: (row: T) => string;
  // official text that must print in full
  full?: boolean;
}

class ReportWriter {
  y = MARGIN;

  constructor(readonly doc: jsPDF) {}

  newPage() {
    this.doc.addPage();
    this.y = MARGIN;
  }

  ensure(height: number) {
    if (this.y + height > BOTTOM) this.newPage();
  }

  wrap(text: string, maxWidth: number, full = false): string[] {
    const { doc } = this;
    const lines: string[] = [];
    for (const paragraph of (full ? pdfSafe(text) : clip(text)).split("\n")) {
      const words = paragraph.split(/ +/).filter((w) => w.length > 0);
      if (words.length === 0) {
        lines.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (doc.getTextWidth(candidate) <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line) {
          lines.push(line);
          line = "";
        }
        if (doc.getTextWidth(word) <= maxWidth) {
          line = word;
          continue;
        }
        let chunk = "";
        for (const ch of word) {
          if (doc.getTextWidth(chunk + ch) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  font(size: number, style: "normal" | "bold" = "normal", color: Rgb = BODY) {
    this.doc.setFont("helvetica", style);
    this.doc.setFontSize(size);
    this.doc.setTextColor(color[0], color[1], color[2]);
  }

  heading(text: string, followingHeight = 24) {
    this.ensure(14 + followingHeight);
    this.y += 4;
    this.font(13, "bold", INK);
    this.doc.text(pdfSafe(text), MARGIN, this.y);
    this.y += 2.5;
    this.doc.setDrawColor(BRAND[0], BRAND[1], BRAND[2]);
    this.doc.setLineWidth(0.5);
    this.doc.line(MARGIN, this.y, MARGIN + 18, this.y);
    this.doc.setLineWidth(0.2);
    this.y += 6;
  }

  paragraph(
    text: string,
    opts: { size?: number; color?: Rgb; style?: "normal" | "bold" } = {}
  ) {
    const size = opts.size ?? 10;
    const lh = size * 0.5;
    this.font(size, opts.style ?? "normal", opts.color ?? BODY);
    for (const line of this.wrap(text, CONTENT_W, true)) {
      this.ensure(lh + 1);
      this.doc.text(line, MARGIN, this.y);
      this.y += lh;
    }
    this.y += 2;
  }

  note(text: string) {
    const size = 8.5;
    const lh = size * 0.5;
    this.font(size, "normal", [146, 64, 14]);
    const lines = this.wrap(text, CONTENT_W - 8);
    const h = lines.length * lh + 5;
    this.ensure(h);
    this.doc.setFillColor(254, 243, 199);
    this.doc.roundedRect(MARGIN, this.y, CONTENT_W, h, 1.5, 1.5, "F");
    let ty = this.y + 4.2;
    for (const line of lines) {
      this.doc.text(line, MARGIN + 4, ty);
      ty += lh;
    }
    this.y += h + 3;
  }

  empty(text: string) {
    this.font(9.5, "normal", MUTED);
    this.ensure(7);
    this.doc.text(pdfSafe(text), MARGIN, this.y);
    this.y += 7;
  }

  table<T>(columns: Column<T>[], rows: T[]) {
    const { doc } = this;
    const size = 8;
    const lh = 3.7;
    const pad = 1.6;
    const headerH = 6.5;

    const drawHeader = () => {
      doc.setFillColor(INK[0], INK[1], INK[2]);
      doc.rect(MARGIN, this.y, CONTENT_W, headerH, "F");
      this.font(size, "bold", [255, 255, 255]);
      let x = MARGIN;
      for (const col of columns) {
        doc.text(pdfSafe(col.header), x + pad, this.y + 4.4);
        x += col.width;
      }
      this.y += headerH;
    };

    const layoutRow = (row: T) => {
      this.font(size, "normal", BODY);
      const cells = columns.map((col) => {
        let lines = this.wrap(col.get(row), col.width - pad * 2, col.full);
        if (!col.full && lines.length > MAX_CELL_LINES) {
          lines = lines.slice(0, MAX_CELL_LINES);
          const last = lines[MAX_CELL_LINES - 1];
          lines[MAX_CELL_LINES - 1] = `${last.slice(0, Math.max(0, last.length - 3))}...`;
        }
        return lines;
      });
      const total = Math.max(...cells.map((c) => c.length), 1);
      return { cells, total, height: total * lh + pad * 2 };
    };

    const freshPageRoom = BOTTOM - MARGIN - headerH;
    let first = true;
    let index = 0;
    for (const row of rows) {
      const laid = layoutRow(row);
      // a row that fits on a page stays whole; only a taller row continues across pages
      const needed = laid.height <= freshPageRoom ? laid.height : lh * 2 + pad * 2;
      if (first) {
        this.ensure(headerH + needed);
        drawHeader();
        first = false;
      } else if (this.y + needed > BOTTOM) {
        this.newPage();
        drawHeader();
      }

      let ptr = 0;
      while (ptr < laid.total) {
        const room = Math.floor((BOTTOM - this.y - pad * 2) / lh);
        const count = Math.max(1, Math.min(laid.total - ptr, room));
        const sliceH = count * lh + pad * 2;
        if (index % 2 === 1) {
          doc.setFillColor(243, 244, 246);
          doc.rect(MARGIN, this.y, CONTENT_W, sliceH, "F");
        }
        this.font(size, "normal", BODY);
        let x = MARGIN;
        laid.cells.forEach((lines, c) => {
          let ty = this.y + pad + 2.7;
          for (const line of lines.slice(ptr, ptr + count)) {
            doc.text(line, x + pad, ty);
            ty += lh;
          }
          x += columns[c].width;
        });
        this.y += sliceH;
        ptr += count;
        if (ptr < laid.total) {
          this.newPage();
          drawHeader();
        }
      }
      doc.setDrawColor(RULE[0], RULE[1], RULE[2]);
      doc.line(MARGIN, this.y, MARGIN + CONTENT_W, this.y);
      index += 1;
    }
    this.y += 4;
  }
}

function domainLabel(d: AssessmentDomainResult): string {
  return d.domain_name ? `${d.domain_code} ${d.domain_name}` : d.domain_code;
}

function dueText(item: PoamItem, today: string): string {
  if (!item.due_date) return "No due date";
  return isOverdue(item, today) ? `${item.due_date} (overdue)` : item.due_date;
}

function poamColumns(
  ownerLabel: (id: string | null) => string,
  today: string,
  withAudit: boolean
): Column<PoamItem>[] {
  const cols: Column<PoamItem>[] = [
    {
      header: "Priority",
      width: 16,
      get: (i) => POAM_PRIORITY_LABEL[i.priority],
    },
    {
      header: "Remediation item",
      width: withAudit ? 64 : 80,
      get: (i) => i.title,
    },
    {
      header: "Current status",
      width: 26,
      get: (i) => POAM_STATUS_LABEL[i.status],
    },
    { header: "Owner", width: 34, get: (i) => ownerLabel(i.owner_user_id) },
    { header: "Due", width: 26, get: (i) => dueText(i, today) },
  ];
  if (withAudit) {
    cols.push({
      header: "Audit ref",
      width: 16,
      get: (i) => i.assessment_id.slice(0, 8),
    });
  }
  return cols;
}

function drawChart(w: ReportWriter, domains: AssessmentDomainResult[]) {
  const { doc } = w;
  const labelW = 58;
  const valueW = 40;
  const plotX = MARGIN + labelW;
  const plotW = CONTENT_W - labelW - valueW;
  const rowH = 11;

  w.ensure(14 + Math.min(domains.length, 2) * rowH);
  w.font(8, "normal", MUTED);
  for (let t = 0; t <= MATURITY_SCALE_MAX; t++) {
    const tx = plotX + (plotW * t) / MATURITY_SCALE_MAX;
    doc.text(String(t), tx, w.y, { align: "center" });
  }
  w.y += 2;

  doc.setFillColor(INK[0], INK[1], INK[2]);
  doc.rect(MARGIN, w.y, 3, 3, "F");
  w.font(8, "normal", BODY);
  doc.text("Current", MARGIN + 4.5, w.y + 2.4);
  doc.setFillColor(196, 181, 253);
  doc.rect(MARGIN + 22, w.y, 3, 3, "F");
  doc.text("Target", MARGIN + 26.5, w.y + 2.4);
  w.y += 6;

  for (const d of domains) {
    w.ensure(rowH + 2);
    const current = toNum(d.avg_effective_maturity);
    const target = toNum(d.avg_target_maturity);
    const top = w.y;

    w.font(8.5, "bold", INK);
    const labelLines = w.wrap(domainLabel(d), labelW - 3).slice(0, 2);
    labelLines.forEach((line, i) => doc.text(line, MARGIN, top + 3.4 + i * 3.6));

    const barW = (v: number | null) =>
      v === null
        ? 0
        : (plotW * Math.max(0, Math.min(v, MATURITY_SCALE_MAX))) /
          MATURITY_SCALE_MAX;

    doc.setFillColor(243, 244, 246);
    doc.rect(plotX, top, plotW, 4.2, "F");
    doc.rect(plotX, top + 4.8, plotW, 4.2, "F");
    doc.setFillColor(INK[0], INK[1], INK[2]);
    if (barW(current) > 0) doc.rect(plotX, top, barW(current), 4.2, "F");
    doc.setFillColor(196, 181, 253);
    if (barW(target) > 0) doc.rect(plotX, top + 4.8, barW(target), 4.2, "F");

    w.font(8, "normal", BODY);
    doc.text(
      current === null ? "Current n/a" : `Current ${current.toFixed(2)}`,
      plotX + plotW + 3,
      top + 3.2
    );
    doc.text(
      target === null ? "Target n/a" : `Target ${target.toFixed(2)}`,
      plotX + plotW + 3,
      top + 8
    );
    w.y += rowH;
  }
  w.y += 2;
}

export async function buildAssessmentReportPdf(
  report: AssessmentReport,
  opts: ReportPdfOptions
): Promise<jsPDF> {
  const { jsPDF: JsPdf } = await import("jspdf");
  const doc = new JsPdf({ unit: "mm", format: "a4", orientation: "portrait" });
  const w = new ReportWriter(doc);
  const generated = (opts.generatedAt ?? new Date()).toISOString().slice(0, 10);
  const today = todayUtc();
  const a = report.assessment;
  const rs = report.reviewSummary;
  const tier = a.overall_risk_tier ?? null;

  // Cover band
  doc.setFillColor(INK[0], INK[1], INK[2]);
  doc.rect(0, 0, PAGE_W, 46, "F");
  w.font(10, "bold", [196, 181, 253]);
  doc.text("ASSETRA", MARGIN, 14);
  w.font(20, "bold", [255, 255, 255]);
  doc.text("Security Audit Gap Report", MARGIN, 25);
  w.font(10, "normal", [229, 231, 235]);
  const titleLines = w.wrap(`${opts.organizationName} - ${a.title}`, CONTENT_W).slice(0, 2);
  titleLines.forEach((line, i) => doc.text(line, MARGIN, 32 + i * 5));
  const meta = [
    `Period ${a.period_start} to ${a.period_end}`,
    a.finalized_at ? `Finalized ${a.finalized_at.slice(0, 10)}` : null,
    rs ? `Controls reviewed: ${rs.reviewedControls} of ${rs.totalControls}` : null,
    `Exported ${generated}`,
  ]
    .filter(Boolean)
    .join("   |   ");
  w.font(8.5, "normal", [156, 163, 175]);
  doc.text(pdfSafe(meta), MARGIN, 42);
  w.y = 56;

  // Score cards
  const gaps = report.domains
    .map((d) => toNum(d.maturity_gap))
    .filter((g): g is number => g !== null);
  const overallGap = gaps.length
    ? gaps.reduce((s, g) => s + g, 0) / gaps.length
    : null;
  const cards: { label: string; value: string; color: Rgb | null }[] = [
    { label: "Overall risk tier", value: tier ?? "n/a", color: tier ? TIER_COLOR[tier] ?? null : null },
    { label: "Overall maturity (1-5)", value: fmtNum(a.overall_maturity, 2), color: null },
    { label: "Residual risk score", value: fmtNum(a.overall_residual_risk, 2), color: null },
    { label: "Average maturity gap", value: fmtNum(overallGap, 2), color: null },
  ];
  const gap = 3;
  const cardW = (CONTENT_W - gap * 3) / 4;
  cards.forEach((card, i) => {
    const x = MARGIN + i * (cardW + gap);
    const fill = card.color ?? [243, 244, 246];
    doc.setFillColor(fill[0], fill[1], fill[2]);
    doc.roundedRect(x, w.y, cardW, 22, 2, 2, "F");
    w.font(8, "normal", card.color ? [255, 255, 255] : MUTED);
    doc.text(pdfSafe(card.label), x + cardW / 2, w.y + 7, { align: "center" });
    w.font(15, "bold", card.color ? [255, 255, 255] : INK);
    doc.text(pdfSafe(card.value), x + cardW / 2, w.y + 16, { align: "center" });
  });
  w.y += 28;

  if (rs && rs.reviewedControls < rs.totalControls) {
    w.note(
      `Controls reviewed: ${rs.reviewedControls} of ${rs.totalControls}. ${rs.totalControls - rs.reviewedControls} control(s) were not explicitly reviewed before this legacy audit was finalized.`
    );
  }
  if (!report.frozen.findings) {
    w.note(
      "Open findings and asset scan scores in this report were calculated at export time. They were not frozen when the audit was finalized."
    );
  }
  if (!report.frozen.executiveSummary) {
    w.note(
      "The executive summary was calculated at export time. It was not frozen when the audit was finalized."
    );
  }
  w.note(
    "Remediation item status and ownership are live and show the current state at export time, not the state at finalization."
  );
  if (report.poamGenerationMissing) {
    w.note(
      "Remediation items for this audit have not been created yet, so the remediation lists below may be incomplete."
    );
  }

  w.heading("Executive summary");
  w.paragraph(report.executiveSummary || "No executive summary is available.");
  if (a.auditor_summary) {
    w.paragraph("Auditor summary", { style: "bold", color: INK });
    w.paragraph(a.auditor_summary);
  }

  w.heading("Current vs target maturity by function", 16 + report.domains.length * 11);
  if (report.domains.length === 0) w.empty("No functions were scored.");
  else drawChart(w, report.domains);

  w.heading("Function results");
  w.table(
    [
      { header: "Function", width: 52, get: (d: AssessmentDomainResult) => domainLabel(d) },
      { header: "Claimed", width: 18, get: (d) => fmtNum(d.avg_claimed_maturity) },
      { header: "Current", width: 18, get: (d) => fmtNum(d.avg_effective_maturity) },
      { header: "Target", width: 18, get: (d) => fmtNum(d.avg_target_maturity) },
      { header: "Gap", width: 14, get: (d) => fmtNum(d.maturity_gap) },
      { header: "Residual risk", width: 24, get: (d) => fmtNum(d.avg_residual_risk, 2) },
      { header: "Conflicts", width: 18, get: (d) => String(d.open_conflicts_count ?? 0) },
      { header: "Unverified", width: 20, get: (d) => String(d.unverified_count ?? 0) },
    ],
    report.domains
  );

  w.heading("Asset snapshot at finalization");
  if (report.assetSnapshots.length === 0) w.empty("No assets were in scope.");
  else
    w.table(
      [
        { header: "Asset", width: 52, get: (s) => s.name },
        { header: "Type", width: 24, get: (s) => s.asset_type.replace(/_/g, " ") },
        { header: "Env", width: 18, get: (s) => s.environment ?? "-" },
        {
          header: "CIA impact",
          width: 28,
          get: (s) => `${s.cia_impact_score}${s.is_high_cia ? " (high)" : ""}`,
        },
        {
          header: "Scan score",
          width: 30,
          get: (s) =>
            s.latest_scan_score === null
              ? "No scan"
              : `${fmtNum(s.latest_scan_score, 0)}${s.latest_scan_at ? ` on ${s.latest_scan_at.slice(0, 10)}` : ""}`,
        },
        { header: "Open findings", width: 30, get: (s) => String(s.open_findings_count) },
      ],
      report.assetSnapshots
    );

  w.heading("Open scan findings");
  if (report.openFindings.length === 0) w.empty("No open scan findings.");
  else
    w.table(
      [
        { header: "Asset", width: 32, get: (f) => f.asset_name ?? "-" },
        { header: "Severity", width: 17, get: (f) => f.severity },
        { header: "Control", width: 19, get: (f) => f.control_code },
        { header: "Finding", width: 56, get: (f) => f.title },
        { header: "Recommended fix", width: 58, get: (f) => f.remediation_hint },
      ],
      report.openFindings
    );

  w.heading("Conflicts and auditor overrides");
  if (report.conflictsAndOverrides.length === 0)
    w.empty("No evidence conflicts or auditor overrides.");
  else
    w.table(
      [
        {
          header: "Control",
          width: 46,
          get: (r) => `${r.control_code} ${r.control_title}`,
        },
        {
          header: "Flags",
          width: 26,
          get: (r) =>
            r.flags.length ? r.flags.map((f) => f.replace(/_/g, " ").toLowerCase()).join(", ") : "-",
        },
        {
          header: "Claimed / eff.",
          width: 24,
          get: (r) => `${fmtNum(r.claimed_maturity, 0)} / ${fmtNum(r.effective_maturity, 2)}`,
        },
        {
          header: "Override",
          width: 18,
          get: (r) =>
            r.auditor_override_maturity === null ? "-" : fmtNum(r.auditor_override_maturity, 2),
        },
        {
          header: "Auditor reason / comment",
          width: 68,
          full: true,
          get: (r) => auditorNotes(r),
        },
      ],
      report.conflictsAndOverrides
    );

  w.heading("Remediation items (POA&M) - current status");
  if (report.poamItems.length === 0) w.empty("No remediation items for this audit.");
  else w.table(poamColumns(opts.ownerLabel, today, false), report.poamItems);

  w.heading("Tracked in another audit");
  if (report.trackedInEarlierAudits.length === 0)
    w.empty("No gaps in this audit are tracked in another audit.");
  else {
    w.paragraph(
      "These gaps already have a remediation item in a different audit, whatever its status. Closed and accepted items stay listed so the record is not lost. Status is current.",
      { size: 9, color: MUTED }
    );
    w.table(poamColumns(opts.ownerLabel, today, true), report.trackedInEarlierAudits);
  }

  // Footer on every page
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]);
    doc.line(MARGIN, PAGE_H - 12, PAGE_W - MARGIN, PAGE_H - 12);
    w.font(8, "normal", MUTED);
    doc.text(
      pdfSafe(`Assetra - ${opts.organizationName} - ${a.title}`.slice(0, 90)),
      MARGIN,
      PAGE_H - 7.5
    );
    doc.text(`Page ${i} of ${total}`, PAGE_W - MARGIN, PAGE_H - 7.5, {
      align: "right",
    });
  }

  return doc;
}

export async function exportAssessmentReportPDF(
  report: AssessmentReport,
  opts: ReportPdfOptions
): Promise<void> {
  if (typeof window === "undefined") return;
  const doc = await buildAssessmentReportPdf(report, opts);
  const day = (report.assessment.finalized_at ?? new Date().toISOString()).slice(0, 10);
  doc.save(
    `assetra-report-${slug(opts.organizationName)}-${slug(report.assessment.title)}-${day}.pdf`
  );
}
