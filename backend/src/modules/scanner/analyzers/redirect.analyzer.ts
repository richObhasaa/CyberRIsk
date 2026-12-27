import { AppError } from "../../../middleware/errorHandler";
import { createFinding, type NormalizedFinding } from "../controlMap";
import { pinnedFetch, type ResolvedTarget } from "../ssrfGuard";

export interface RedirectObservation {
  httpProbedUrl: string;
  finalUrl: string | null;
  hops: string[];
  statusCode?: number;
  error?: string | null;
}

export function evaluateRedirect(obs: RedirectObservation): NormalizedFinding[] {
  const findings: NormalizedFinding[] = [];

  if (obs.finalUrl && obs.finalUrl.toLowerCase().startsWith("http://")) {
    findings.push(
      createFinding(
        "NO_HTTPS_REDIRECT",
        "high",
        `Plaintext probe to ${obs.httpProbedUrl} remained on HTTP (${obs.finalUrl}) instead of redirecting to HTTPS.`,
        {
          httpProbedUrl: obs.httpProbedUrl,
          finalUrl: obs.finalUrl,
          hops: obs.hops,
          statusCode: obs.statusCode ?? null,
        }
      )
    );
  }

  let seenHttps = false;
  for (const hop of obs.hops) {
    const normalized = hop.toLowerCase();
    if (normalized.startsWith("https://")) {
      seenHttps = true;
    } else if (seenHttps && normalized.startsWith("http://")) {
      findings.push(
        createFinding(
          "INSECURE_REDIRECT_HOP",
          "medium",
          `Redirect chain downgraded from HTTPS to HTTP at ${hop}.`,
          {
            httpProbedUrl: obs.httpProbedUrl,
            finalUrl: obs.finalUrl,
            hops: obs.hops,
            downgradedHop: hop,
          }
        )
      );
      break;
    }
  }

  return findings;
}

export async function probeHttpRedirect(
  target: ResolvedTarget,
  timeoutMs = 4000,
  allowedPorts?: ReadonlySet<number>
): Promise<RedirectObservation> {
  const portSuffix =
    target.url.port && target.url.protocol === "http:" ? `:${target.url.port}` : "";
  const httpProbedUrl = `http://${target.hostname}${portSuffix}/`;

  try {
    const result = await pinnedFetch(
      httpProbedUrl,
      allowedPorts ? { timeoutMs, allowedPorts } : { timeoutMs }
    );
    return {
      httpProbedUrl,
      finalUrl: result.finalUrl,
      hops: result.hops,
      statusCode: result.statusCode,
    };
  } catch (err) {
    if (
      err instanceof AppError &&
      (err.code === "SSRF_BLOCKED" || err.code === "PORT_REQUIRES_VERIFIED_DOMAIN")
    ) {
      throw err;
    }
    return {
      httpProbedUrl,
      finalUrl: null,
      hops: [],
      error: err instanceof Error ? err.message : "HTTP redirect probe failed",
    };
  }
}
