import { describe, expect, it } from "vitest";
import {
  evaluateControlRules,
  isPassingLinkedScan,
  type AssetScanContext,
  type ControlRuleInput,
} from "../../src/engine/rules.engine";
import {
  aggregateAssessmentSummary,
  aggregateDomainResults,
  calculateControlRisk,
  classifyRiskTier,
  type DomainControlInput,
} from "../../src/engine/risk.engine";

function makeAsset(overrides: Partial<AssetScanContext> = {}): AssetScanContext {
  return {
    assetId: "asset-1",
    assetType: "web_app",
    hasUrl: true,
    isHighCIA: true,
    ciaImpactScore: 4,
    latestScanAt: "2026-06-15T12:00:00Z",
    openFindings: [],
    checkedControlCodes: ["PR.DS-02"],
    ...overrides,
  };
}

function makeRuleInput(
  overrides: Partial<ControlRuleInput> = {}
): ControlRuleInput {
  return {
    controlCode: "PR.DS-02",
    applicableAssetTypes: ["web_app", "api"],
    isApplicable: true,
    claimedMaturity: 4,
    linkedEvidence: [],
    inScopeAssets: [],
    periodStart: "2026-01-01",
    periodEnd: "2026-06-30",
    isDraft: false,
    auditorOverrideMaturity: null,
    auditorOverrideReason: null,
    now: new Date("2026-06-20T00:00:00Z"),
    ...overrides,
  };
}

describe("isPassingLinkedScan", () => {
  it("returns false when applicableAssetTypes has no scannable types", () => {
    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["database", "server"],
        inScopeAssets: [makeAsset({ assetType: "web_app" })],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: false,
      })
    ).toBe(false);
  });

  it("returns false when no matching asset has a URL", () => {
    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["web_app"],
        inScopeAssets: [makeAsset({ assetType: "web_app", hasUrl: false })],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: false,
      })
    ).toBe(false);
  });

  it("returns true for fresh scan with only low/medium or unrelated findings", () => {
    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["web_app"],
        inScopeAssets: [
          makeAsset({
            latestScanAt: "2026-06-15T00:00:00Z",
            openFindings: [
              { controlCode: "PR.DS-02", severity: "low", status: "open" },
              { controlCode: "PR.DS-02", severity: "medium", status: "open" },
              { controlCode: "PR.DS-02", severity: "critical", status: "resolved" },
              { controlCode: "ID.AM-01", severity: "critical", status: "open" },
            ],
          }),
        ],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: false,
      })
    ).toBe(true);
  });

  it("returns false when the latest scan did not actually check the control", () => {
    const input = {
      applicableAssetTypes: ["web_app"],
      controlCode: "PR.DS-02",
      periodStart: "2026-01-01",
      isDraft: false,
    };
    expect(
      isPassingLinkedScan({
        ...input,
        inScopeAssets: [makeAsset({ checkedControlCodes: [] })],
      })
    ).toBe(false);
    expect(
      isPassingLinkedScan({
        ...input,
        inScopeAssets: [makeAsset({ checkedControlCodes: ["CTRL-ENC-TRANSIT"] })],
      })
    ).toBe(false);
    expect(
      isPassingLinkedScan({ ...input, inScopeAssets: [makeAsset()] })
    ).toBe(true);
  });

  it("uses 30-day lookback when isDraft=true and periodStart when isDraft=false", () => {
    const now = new Date("2026-06-20T00:00:00Z");
    const fortyDaysAgo = "2026-05-10T00:00:00Z";
    const twentyDaysAgo = "2026-06-01T00:00:00Z";

    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["api"],
        inScopeAssets: [makeAsset({ assetType: "api", latestScanAt: fortyDaysAgo })],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: true,
        now,
      })
    ).toBe(false);

    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["api"],
        inScopeAssets: [makeAsset({ assetType: "api", latestScanAt: twentyDaysAgo })],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: true,
        now,
      })
    ).toBe(true);

    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["api"],
        inScopeAssets: [makeAsset({ assetType: "api", latestScanAt: fortyDaysAgo })],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: false,
        now,
      })
    ).toBe(true);
  });

  it("requires every matching scannable asset to have a fresh passing scan", () => {
    expect(
      isPassingLinkedScan({
        applicableAssetTypes: ["web_app", "api"],
        inScopeAssets: [
          makeAsset({ assetId: "a1", assetType: "web_app", latestScanAt: "2026-06-15T00:00:00Z" }),
          makeAsset({ assetId: "a2", assetType: "api", latestScanAt: null }),
        ],
        controlCode: "PR.DS-02",
        periodStart: "2026-01-01",
        isDraft: false,
      })
    ).toBe(false);
  });
});

describe("evaluateControlRules", () => {
  it("R1: returns null effective maturity and no flags when not applicable", () => {
    const result = evaluateControlRules(
      makeRuleInput({
        isApplicable: false,
        claimedMaturity: 5,
        inScopeAssets: [
          makeAsset({
            openFindings: [{ controlCode: "PR.DS-02", severity: "critical", status: "open" }],
          }),
        ],
        auditorOverrideMaturity: 4,
        auditorOverrideReason: "This reason is plenty long enough",
      })
    );

    expect(result).toEqual({
      flags: [],
      effectiveMaturity: null,
      overridden: false,
      passingLinkedScan: false,
    });
  });

  it("R2: flags STALE_EVIDENCE for expiresAt < periodEnd and excludes it from R3", () => {
    const expired = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: 4,
        periodEnd: "2026-06-30",
        linkedEvidence: [
          { id: "ev-1", expiresAt: "2026-06-29", auditorStatus: "verified" },
        ],
      })
    );

    expect(expired.flags).toContain("STALE_EVIDENCE");
    expect(expired.flags).toContain("UNVERIFIED_CLAIM");
    expect(expired.effectiveMaturity).toBe(2.5);
    expect(expired.overridden).toBe(false);

    const boundaryValid = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: 4,
        periodEnd: "2026-06-30",
        linkedEvidence: [
          { id: "ev-2", expiresAt: "2026-06-30", auditorStatus: "pending" },
        ],
      })
    );

    expect(boundaryValid.flags).toEqual([]);
    expect(boundaryValid.effectiveMaturity).toBe(4);
  });

  it("R2: handles null claimedMaturity while still reporting STALE_EVIDENCE", () => {
    const result = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: null,
        periodEnd: "2026-06-30",
        linkedEvidence: [
          { id: "ev-1", expiresAt: "2026-05-01T23:59:59Z", auditorStatus: "pending" },
        ],
      })
    );

    expect(result.flags).toEqual(["STALE_EVIDENCE"]);
    expect(result.effectiveMaturity).toBeNull();
    expect(result.overridden).toBe(false);
  });

  it("R3: caps unverified claims >= 3 at 2.5, and allows passing scan with low CAA_MISSING", () => {
    const unverified = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: 4,
        linkedEvidence: [
          { id: "ev-rej", expiresAt: "2026-12-31", auditorStatus: "rejected" },
        ],
      })
    );

    expect(unverified).toEqual({
      flags: ["UNVERIFIED_CLAIM"],
      effectiveMaturity: 2.5,
      overridden: false,
      passingLinkedScan: false,
    });

    const verifiedByScan = evaluateControlRules(
      makeRuleInput({
        controlCode: "CAA_MISSING",
        claimedMaturity: 4,
        inScopeAssets: [
          makeAsset({
            latestScanAt: "2026-06-18T10:00:00Z",
            checkedControlCodes: ["CAA_MISSING"],
            openFindings: [
              { controlCode: "CAA_MISSING", severity: "low", status: "open" },
            ],
          }),
        ],
      })
    );

    expect(verifiedByScan).toEqual({
      flags: [],
      effectiveMaturity: 4,
      overridden: false,
      passingLinkedScan: true,
    });
  });

  it("R3: does not flag claims below 3 without evidence", () => {
    const result = evaluateControlRules(makeRuleInput({ claimedMaturity: 2 }));
    expect(result.flags).toEqual([]);
    expect(result.effectiveMaturity).toBe(2);
  });

  it("R4: caps claimed >= 4 at 2.0 on High-CIA conflict, ignores Low-CIA asset", () => {
    const highCiaConflict = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: 4,
        linkedEvidence: [
          { id: "ev-ok", expiresAt: "2026-12-31", auditorStatus: "verified" },
        ],
        inScopeAssets: [
          makeAsset({
            isHighCIA: true,
            openFindings: [
              { controlCode: "PR.DS-02", severity: "high", status: "open" },
            ],
          }),
        ],
      })
    );

    expect(highCiaConflict.flags).toEqual(["EVIDENCE_CONFLICT"]);
    expect(highCiaConflict.effectiveMaturity).toBe(2);
    expect(highCiaConflict.passingLinkedScan).toBe(false);

    const lowCiaOnly = evaluateControlRules(
      makeRuleInput({
        claimedMaturity: 4,
        linkedEvidence: [
          { id: "ev-ok", expiresAt: "2026-12-31", auditorStatus: "verified" },
        ],
        inScopeAssets: [
          makeAsset({
            isHighCIA: false,
            openFindings: [
              { controlCode: "PR.DS-02", severity: "high", status: "open" },
            ],
          }),
        ],
      })
    );

    expect(lowCiaOnly.flags).toEqual([]);
    expect(lowCiaOnly.effectiveMaturity).toBe(4);
  });

  it("R5: ignores 14-char override reason and applies 15+ char override keeping flags", () => {
    const base = {
      claimedMaturity: 4,
      linkedEvidence: [
        { id: "ev-ok", expiresAt: "2026-12-31", auditorStatus: "verified" as const },
      ],
      inScopeAssets: [
        makeAsset({
          isHighCIA: true,
          openFindings: [
            { controlCode: "PR.DS-02", severity: "high", status: "open" },
          ],
        }),
      ],
    };

    const ignored = evaluateControlRules(
      makeRuleInput({
        ...base,
        auditorOverrideMaturity: 3.5,
        auditorOverrideReason: "12345678901234", // 14 chars
      })
    );
    expect(ignored.flags).toEqual(["EVIDENCE_CONFLICT"]);
    expect(ignored.effectiveMaturity).toBe(2);
    expect(ignored.overridden).toBe(false);

    const applied = evaluateControlRules(
      makeRuleInput({
        ...base,
        auditorOverrideMaturity: 3.5,
        auditorOverrideReason: "123456789012345", // 15 chars
      })
    );
    expect(applied.flags).toEqual(["EVIDENCE_CONFLICT"]);
    expect(applied.effectiveMaturity).toBe(3.5);
    expect(applied.overridden).toBe(true);
  });
});

describe("classifyRiskTier", () => {
  it("classifies boundaries accurately", () => {
    expect(classifyRiskTier(0)).toBe("LOW");
    expect(classifyRiskTier(5)).toBe("LOW");
    expect(classifyRiskTier(5.01)).toBe("MEDIUM");
    expect(classifyRiskTier(10)).toBe("MEDIUM");
    expect(classifyRiskTier(10.01)).toBe("HIGH");
    expect(classifyRiskTier(15)).toBe("HIGH");
    expect(classifyRiskTier(15.01)).toBe("CRITICAL");
    expect(classifyRiskTier(25)).toBe("CRITICAL");
  });
});

describe("calculateControlRisk", () => {
  it("computes residual risk with 85% max reduction cap at maturity 5", () => {
    const m5 = calculateControlRisk({
      applicableAssetTypes: ["web_app"],
      inScopeAssets: [{ assetType: "web_app", ciaImpactScore: 5 }],
      openFindingsForControl: [{ severity: "high" }], // 3 + 1 = 4 -> 4 * 5 = 20
      effectiveMaturity: 5,
    });
    expect(m5).toEqual({
      inherentImpact: 5,
      inherentLikelihood: 4,
      inherentScore: 20,
      controlEffectiveness: 1,
      residualScore: 3,
      riskTier: "LOW",
    });

    const m2 = calculateControlRisk({
      applicableAssetTypes: ["web_app"],
      inScopeAssets: [{ assetType: "web_app", ciaImpactScore: 5 }],
      openFindingsForControl: [{ severity: "high" }],
      effectiveMaturity: 2,
    });
    expect(m2).toEqual({
      inherentImpact: 5,
      inherentLikelihood: 4,
      inherentScore: 20,
      controlEffectiveness: 0.4,
      residualScore: 13.2,
      riskTier: "HIGH",
    });
  });

  it("applies exposure likelihood bumps +1.5 / +1.0 / +0.5 capped at 5.0", () => {
    const crit = calculateControlRisk({
      applicableAssetTypes: ["api"],
      inScopeAssets: [{ assetType: "api", ciaImpactScore: 4 }],
      openFindingsForControl: [
        { severity: "medium" },
        { severity: "critical" },
      ],
      baseLikelihood: 3,
      effectiveMaturity: null,
    });
    expect(crit.inherentLikelihood).toBe(4.5);
    expect(crit.inherentScore).toBe(18);
    expect(crit.controlEffectiveness).toBeNull();
    expect(crit.residualScore).toBeNull();
    expect(crit.riskTier).toBeNull();

    const capped = calculateControlRisk({
      applicableAssetTypes: ["api"],
      inScopeAssets: [{ assetType: "api", ciaImpactScore: 4 }],
      openFindingsForControl: [{ severity: "critical" }],
      baseLikelihood: 4,
      effectiveMaturity: 3,
    });
    expect(capped.inherentLikelihood).toBe(5);

    const med = calculateControlRisk({
      applicableAssetTypes: ["api"],
      inScopeAssets: [{ assetType: "api", ciaImpactScore: 4 }],
      openFindingsForControl: [{ severity: "medium" }],
      baseLikelihood: 3,
      effectiveMaturity: 3,
    });
    expect(med.inherentLikelihood).toBe(3.5);
  });

  it("falls back to max in-scope asset impact, then 3.0 when no assets exist", () => {
    const fallbackAssets = calculateControlRisk({
      applicableAssetTypes: ["cloud"],
      inScopeAssets: [
        { assetType: "web_app", ciaImpactScore: 2 },
        { assetType: "database", ciaImpactScore: 4.5 },
      ],
      openFindingsForControl: [],
      effectiveMaturity: 3,
    });
    expect(fallbackAssets.inherentImpact).toBe(4.5);

    const noAssets = calculateControlRisk({
      applicableAssetTypes: ["cloud"],
      inScopeAssets: [],
      openFindingsForControl: [],
      effectiveMaturity: 3,
    });
    expect(noAssets.inherentImpact).toBe(3);
  });
});

describe("aggregateDomainResults & aggregateAssessmentSummary", () => {
  it("excludes non-applicable controls, weights maturity, computes gaps, and summarizes", () => {
    const controls: DomainControlInput[] = [
      {
        domainId: "d-pr",
        domainCode: "PR",
        isApplicable: true,
        weight: 2,
        claimedMaturity: 4,
        effectiveMaturity: 2,
        targetMaturity: 4,
        residualScore: 13.2,
        flags: ["EVIDENCE_CONFLICT"],
      },
      {
        domainId: "d-pr",
        domainCode: "PR",
        isApplicable: true,
        weight: 1,
        claimedMaturity: 3,
        effectiveMaturity: 2.5,
        targetMaturity: 3,
        residualScore: 6.8,
        flags: ["UNVERIFIED_CLAIM"],
      },
      {
        domainId: "d-pr",
        domainCode: "PR",
        isApplicable: false,
        weight: 5,
        claimedMaturity: 5,
        effectiveMaturity: 5,
        targetMaturity: 5,
        residualScore: 1,
        flags: ["EVIDENCE_CONFLICT", "UNVERIFIED_CLAIM"],
      },
      {
        domainId: "d-id",
        domainCode: "ID",
        isApplicable: true,
        weight: 1,
        claimedMaturity: 5,
        effectiveMaturity: 5,
        targetMaturity: 4,
        residualScore: 3,
        flags: [],
      },
      {
        domainId: "d-na",
        domainCode: "NA",
        isApplicable: false,
        weight: 1,
        claimedMaturity: null,
        effectiveMaturity: null,
        targetMaturity: 3,
        residualScore: null,
        flags: [],
      },
    ];

    const domains = aggregateDomainResults(controls);
    expect(domains).toHaveLength(3);

    // PR: weighted claimed = (8+3)/3 = 3.67, effective = (4+2.5)/3 = 2.17, target = (8+3)/3 = 3.67, gap = 1.50
    // avgResidual = (13.2+6.8)/2 = 10.00
    expect(domains[0]).toEqual({
      domainId: "d-pr",
      domainCode: "PR",
      avgClaimedMaturity: 3.67,
      avgEffectiveMaturity: 2.17,
      avgTargetMaturity: 3.67,
      maturityGap: 1.5,
      avgResidualRisk: 10,
      openConflictsCount: 1,
      unverifiedCount: 1,
    });

    // ID: effective 5 > target 4 -> gap clamped to 0
    expect(domains[1]).toEqual({
      domainId: "d-id",
      domainCode: "ID",
      avgClaimedMaturity: 5,
      avgEffectiveMaturity: 5,
      avgTargetMaturity: 4,
      maturityGap: 0,
      avgResidualRisk: 3,
      openConflictsCount: 0,
      unverifiedCount: 0,
    });

    // NA: all non-applicable
    expect(domains[2]).toEqual({
      domainId: "d-na",
      domainCode: "NA",
      avgClaimedMaturity: null,
      avgEffectiveMaturity: null,
      avgTargetMaturity: null,
      maturityGap: null,
      avgResidualRisk: null,
      openConflictsCount: 0,
      unverifiedCount: 0,
    });

    // Summary averages PR & ID (ignores NA nulls): maturity=(2.17+5)/2=3.585 -> toFixed(2)=3.58, risk=(10+3)/2=6.5 -> MEDIUM
    expect(aggregateAssessmentSummary(domains)).toEqual({
      overallMaturity: 3.58,
      overallResidualRisk: 6.5,
      overallRiskTier: "MEDIUM",
    });

    expect(aggregateAssessmentSummary([])).toEqual({
      overallMaturity: null,
      overallResidualRisk: null,
      overallRiskTier: null,
    });
  });
});
