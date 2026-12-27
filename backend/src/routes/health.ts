import { Router } from "express";
import { supabaseAdmin } from "../db/supabase";

const router = Router();

/**
 * GET /api/v1/health
 * Confirms the Assetra API server is up and can reach Supabase without
 * sending the secret key in a raw Authorization Bearer header.
 */
router.get("/", async (_req, res) => {
  let supabaseStatus: "connected" | "unreachable" = "unreachable";

  try {
    const { error } = await supabaseAdmin
      .from("frameworks")
      .select("id")
      .limit(1);

    if (!error) {
      supabaseStatus = "connected";
    }
  } catch {
    // Supabase unreachable — still return 200 so load balancers
    // know the API itself is alive; the supabase field signals the issue.
  }

  res.json({
    success: true,
    status: "ok",
    service: "assetra-api",
    timestamp: new Date().toISOString(),
    supabase: supabaseStatus,
  });
});

export default router;

