import { Router } from "express";
import { getClientIp } from "../../middleware/clientIp";
import { requireAuth } from "../../middleware/requireAuth";
import { requireOrgRole } from "../../middleware/requireOrgRole";
import { validate } from "../../middleware/validate";
import { listOrgAuditLogs } from "../audit-log/auditLog.service";
import {
  acceptInviteParamsSchema,
  auditLogQuerySchema,
  createInviteSchema,
  createOrgSchema,
  inviteParamsSchema,
  memberParamsSchema,
  updateMemberSchema,
  type AuditLogQueryInput,
  type CreateInviteInput,
  type CreateOrgInput,
  type UpdateMemberInput,
} from "./org.schemas";
import {
  acceptInvite,
  cancelInvite,
  createInvite,
  createOrganization,
  listOrganizationMembers,
  listUserOrganizations,
  removeMember,
  updateMember,
} from "./org.service";

export const orgRouter = Router();
export const inviteRouter = Router();

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] : value ?? "";
}

orgRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const organizations = await listUserOrganizations(req.user!.id);
    res.status(200).json({
      success: true,
      organizations,
    });
  } catch (err) {
    next(err);
  }
});

orgRouter.post(
  "/",
  requireAuth,
  validate({ body: createOrgSchema }),
  async (req, res, next) => {
    try {
      const organization = await createOrganization(
        req.user!.id,
        req.body as CreateOrgInput,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        organization,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.get(
  "/:orgId/members",
  requireAuth,
  requireOrgRole(),
  async (req, res, next) => {
    try {
      const result = await listOrganizationMembers(
        req.orgMembership!.organizationId,
        req.orgMembership!.role
      );
      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.get(
  "/:orgId/audit-logs",
  requireAuth,
  requireOrgRole(["org_admin", "security_lead", "auditor"]),
  validate({ query: auditLogQuerySchema }),
  async (req, res, next) => {
    try {
      const query = req.query as unknown as AuditLogQueryInput;
      const result = await listOrgAuditLogs(req.orgMembership!.organizationId, {
        limit: query.limit,
        offset: query.offset,
        action: query.action,
        entityType: query.entity_type,
      });
      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.post(
  "/:orgId/invites",
  requireAuth,
  requireOrgRole(["org_admin"]),
  validate({ body: createInviteSchema }),
  async (req, res, next) => {
    try {
      const invite = await createInvite(
        req.orgMembership!.organizationId,
        req.user!.id,
        req.body as CreateInviteInput,
        getClientIp(req)
      );
      res.status(201).json({
        success: true,
        invite,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.delete(
  "/:orgId/invites/:inviteId",
  requireAuth,
  requireOrgRole(["org_admin"]),
  validate({ params: inviteParamsSchema }),
  async (req, res, next) => {
    try {
      await cancelInvite(
        req.orgMembership!.organizationId,
        getParam(req.params.inviteId),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.patch(
  "/:orgId/members/:memberId",
  requireAuth,
  requireOrgRole(["org_admin"]),
  validate({ params: memberParamsSchema, body: updateMemberSchema }),
  async (req, res, next) => {
    try {
      const member = await updateMember(
        req.orgMembership!.organizationId,
        getParam(req.params.memberId),
        req.user!.id,
        req.body as UpdateMemberInput,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        member,
      });
    } catch (err) {
      next(err);
    }
  }
);

orgRouter.delete(
  "/:orgId/members/:memberId",
  requireAuth,
  requireOrgRole(["org_admin"]),
  validate({ params: memberParamsSchema }),
  async (req, res, next) => {
    try {
      await removeMember(
        req.orgMembership!.organizationId,
        getParam(req.params.memberId),
        req.user!.id,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
      });
    } catch (err) {
      next(err);
    }
  }
);

inviteRouter.post(
  "/:token/accept",
  requireAuth,
  validate({ params: acceptInviteParamsSchema }),
  async (req, res, next) => {
    try {
      const membership = await acceptInvite(
        getParam(req.params.token),
        req.user!,
        getClientIp(req)
      );
      res.status(200).json({
        success: true,
        membership,
      });
    } catch (err) {
      next(err);
    }
  }
);
