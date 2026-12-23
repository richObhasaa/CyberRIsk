import { Router } from "express";
import { supabaseAdmin } from "../../db/supabase";
import { AppError } from "../../middleware/errorHandler";
import { requireAuth } from "../../middleware/requireAuth";

const router = Router();

interface FrameworkDomainRow {
  id: string;
  framework_id: string;
  code: string;
  name: string;
  sort_order: number;
}

interface FrameworkRequirementRow {
  id: string;
  domain_id: string;
  code: string;
  title: string;
  description: string | null;
}

interface MappingRow {
  control_id: string;
  requirement_id: string;
}

interface ControlRow {
  id: string;
  code: string;
  title: string;
  plain_question: string;
  audience_tag: string;
  applicable_asset_types: unknown;
  scoping_tags: unknown;
  rubric_json: unknown;
  weight: number;
  default_target_maturity: number;
}

router.get("/", requireAuth, async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("frameworks")
      .select("id, code, name, version, is_active")
      .eq("is_active", true)
      .order("code", { ascending: true });

    if (error) {
      next(error);
      return;
    }

    res.status(200).json({
      success: true,
      frameworks: data ?? [],
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:code/controls", requireAuth, async (req, res, next) => {
  const rawCode = req.params.code;
  const code = Array.isArray(rawCode) ? rawCode[0] : rawCode;

  try {
    const { data: framework, error: fwError } = await supabaseAdmin
      .from("frameworks")
      .select("id, code, name, version, is_active")
      .eq("code", code)
      .maybeSingle();

    if (fwError) {
      next(fwError);
      return;
    }

    if (!framework) {
      next(new AppError(404, "FRAMEWORK_NOT_FOUND", "Framework not found"));
      return;
    }

    const { data: domainRows, error: domainError } = await supabaseAdmin
      .from("framework_domains")
      .select("id, framework_id, code, name, sort_order")
      .eq("framework_id", framework.id)
      .order("sort_order", { ascending: true });

    if (domainError) {
      next(domainError);
      return;
    }

    const domains = (domainRows ?? []) as FrameworkDomainRow[];
    if (domains.length === 0) {
      res.status(200).json({
        success: true,
        framework,
        domains: [],
        controls: [],
      });
      return;
    }

    const domainById = new Map(domains.map((d) => [d.id, d]));
    const domainIds = domains.map((d) => d.id);

    const { data: reqRows, error: reqError } = await supabaseAdmin
      .from("framework_requirements")
      .select("id, domain_id, code, title, description")
      .in("domain_id", domainIds);

    if (reqError) {
      next(reqError);
      return;
    }

    const requirements = (reqRows ?? []) as FrameworkRequirementRow[];
    if (requirements.length === 0) {
      res.status(200).json({
        success: true,
        framework,
        domains,
        controls: [],
      });
      return;
    }

    const reqById = new Map(requirements.map((r) => [r.id, r]));
    const reqIds = requirements.map((r) => r.id);

    const { data: mappingRows, error: mapError } = await supabaseAdmin
      .from("control_framework_mappings")
      .select("control_id, requirement_id")
      .in("requirement_id", reqIds);

    if (mapError) {
      next(mapError);
      return;
    }

    const mappings = (mappingRows ?? []) as MappingRow[];
    const controlIds = Array.from(new Set(mappings.map((m) => m.control_id)));

    if (controlIds.length === 0) {
      res.status(200).json({
        success: true,
        framework,
        domains,
        controls: [],
      });
      return;
    }

    const { data: controlRows, error: ctrlError } = await supabaseAdmin
      .from("controls")
      .select(
        "id, code, title, plain_question, audience_tag, applicable_asset_types, scoping_tags, rubric_json, weight, default_target_maturity"
      )
      .in("id", controlIds)
      .order("code", { ascending: true });

    if (ctrlError) {
      next(ctrlError);
      return;
    }

    const reqsByControlId = new Map<
      string,
      Array<{
        id: string;
        code: string;
        title: string;
        description: string | null;
        domain_id: string;
        domain_code: string;
        sort_order: number;
      }>
    >();

    for (const mapping of mappings) {
      const requirement = reqById.get(mapping.requirement_id);
      if (!requirement) continue;
      const domain = domainById.get(requirement.domain_id);
      if (!domain) continue;

      const list = reqsByControlId.get(mapping.control_id) ?? [];
      list.push({
        id: requirement.id,
        code: requirement.code,
        title: requirement.title,
        description: requirement.description,
        domain_id: requirement.domain_id,
        domain_code: domain.code,
        sort_order: domain.sort_order,
      });
      reqsByControlId.set(mapping.control_id, list);
    }

    const controls = ((controlRows ?? []) as ControlRow[]).map((control) => {
      const mappedRequirements = (reqsByControlId.get(control.id) ?? [])
        .sort(
          (a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)
        )
        .map(({ sort_order: _sortOrder, ...req }) => req);

      return {
        ...control,
        domain_code: mappedRequirements[0]?.domain_code ?? null,
        requirements: mappedRequirements,
      };
    });

    res.status(200).json({
      success: true,
      framework,
      domains,
      controls,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
