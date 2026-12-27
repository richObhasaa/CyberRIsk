import net from "node:net";
import tls from "node:tls";
import { createFinding, type NormalizedFinding } from "../controlMap";
import { createPinnedLookup, type ResolvedTarget } from "../ssrfGuard";

export interface TlsObservation {
  available: boolean;
  protocol?: string | null;
  authorized?: boolean;
  authorizationError?: string | null;
  daysRemaining?: number | null;
  subject?: string | null;
  issuer?: string | null;
  error?: string | null;
}

const ALLOWED_TLS = new Set(["TLSv1.2", "TLSv1.3"]);
const MS_PER_DAY = 86_400_000;

export function evaluateTls(obs: TlsObservation): NormalizedFinding[] {
  const findings: NormalizedFinding[] = [];

  if (!obs.available) {
    findings.push(
      createFinding(
        "TLS_UNAVAILABLE",
        "high",
        obs.error
          ? `TLS handshake failed: ${obs.error}`
          : "Target did not complete a TLS handshake on port 443.",
        { error: obs.error ?? null }
      )
    );
    return findings;
  }

  if (obs.protocol && !ALLOWED_TLS.has(obs.protocol)) {
    const severity = obs.protocol === "TLSv1.1" ? "high" : "critical";
    findings.push(
      createFinding(
        "TLS_WEAK_PROTOCOL",
        severity,
        `Server negotiated deprecated protocol ${obs.protocol}.`,
        { protocol: obs.protocol }
      )
    );
  }

  if (obs.authorized === false) {
    findings.push(
      createFinding(
        "TLS_UNTRUSTED_CERT",
        "high",
        obs.authorizationError
          ? `TLS certificate failed trust validation: ${obs.authorizationError}`
          : "TLS certificate could not be validated against trusted certificate authorities.",
        {
          authorizationError: obs.authorizationError ?? null,
          subject: obs.subject ?? null,
          issuer: obs.issuer ?? null,
        }
      )
    );
  }

  if (typeof obs.daysRemaining === "number") {
    if (obs.daysRemaining < 0) {
      findings.push(
        createFinding(
          "TLS_EXPIRED",
          "critical",
          `TLS certificate expired ${Math.abs(obs.daysRemaining)} day(s) ago.`,
          {
            daysRemaining: obs.daysRemaining,
            subject: obs.subject ?? null,
            issuer: obs.issuer ?? null,
          }
        )
      );
    } else if (obs.daysRemaining < 30) {
      findings.push(
        createFinding(
          "TLS_EXPIRING_SOON",
          "medium",
          `TLS certificate expires in ${obs.daysRemaining} day(s).`,
          {
            daysRemaining: obs.daysRemaining,
            subject: obs.subject ?? null,
            issuer: obs.issuer ?? null,
          }
        )
      );
    }
  }

  return findings;
}

function formatPeerField(value: string | string[] | undefined): string | null {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) {
    return value[0].trim();
  }
  return null;
}

export async function probeTls(
  target: ResolvedTarget,
  timeoutMs = 4000
): Promise<TlsObservation> {
  const unbracketedHost =
    target.hostname.startsWith("[") && target.hostname.endsWith("]")
      ? target.hostname.slice(1, -1)
      : target.hostname;
  const servername = net.isIP(unbracketedHost) ? undefined : target.hostname;

  return new Promise((resolve) => {
    let settled = false;
    let socket: tls.TLSSocket | undefined;
    let wallTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (obs: TlsObservation) => {
      if (settled) {
        return;
      }
      settled = true;
      if (wallTimer) {
        clearTimeout(wallTimer);
        wallTimer = undefined;
      }
      if (socket) {
        socket.removeAllListeners();
        socket.on("error", () => {});
        if (!socket.destroyed) {
          socket.destroy();
        }
      }
      resolve(obs);
    };

    wallTimer = setTimeout(() => {
      finish({ available: false, error: "TLS connection timed out" });
    }, timeoutMs);
    wallTimer.unref?.();

    socket = tls.connect({
      host: target.pinnedIp,
      port: 443,
      servername,
      rejectUnauthorized: false,
      timeout: timeoutMs,
      lookup: createPinnedLookup(target.pinnedIp, target.family),
    });

    socket.once("secureConnect", () => {
      const protocol = socket?.getProtocol() ?? null;
      const authorized = socket?.authorized ?? false;
      const rawAuthErr = socket?.authorizationError;
      const authorizationError =
        rawAuthErr instanceof Error
          ? rawAuthErr.message
          : typeof rawAuthErr === "string"
            ? rawAuthErr
            : null;

      const cert = socket?.getPeerCertificate();
      let daysRemaining: number | null = null;
      if (cert && typeof cert.valid_to === "string" && cert.valid_to) {
        const expiryMs = Date.parse(cert.valid_to);
        if (Number.isFinite(expiryMs)) {
          daysRemaining = Math.floor((expiryMs - Date.now()) / MS_PER_DAY);
        }
      }

      const subject = cert?.subject
        ? formatPeerField(cert.subject.CN) ?? formatPeerField(cert.subject.O)
        : null;
      const issuer = cert?.issuer
        ? formatPeerField(cert.issuer.CN) ?? formatPeerField(cert.issuer.O)
        : null;

      finish({
        available: true,
        protocol,
        authorized,
        authorizationError,
        daysRemaining,
        subject,
        issuer,
      });
    });

    socket.once("timeout", () => {
      finish({ available: false, error: "TLS connection timed out" });
    });

    socket.once("error", (err) => {
      finish({ available: false, error: err.message || "TLS connection error" });
    });
  });
}
