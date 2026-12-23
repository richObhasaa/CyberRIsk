import type { FindingSeverity } from "../../engine/scan.diff";

export type ScannerControlCode =
  | "CTRL-ENC-TRANSIT"
  | "CTRL-WEB-HARDENING"
  | "CTRL-DOMAIN-DNS"
  | "CTRL-NET-EXPOSURE";

export interface NormalizedFinding {
  findingType: string;
  controlCode: ScannerControlCode;
  severity: FindingSeverity;
  title: string;
  description: string;
  remediationHint: string;
  evidenceDetail: Record<string, unknown>;
}

export const SEVERITY_WEIGHTS: Record<FindingSeverity, number> = {
  critical: 30,
  high: 20,
  medium: 10,
  low: 5,
};

export interface FindingControlMeta {
  controlCode: ScannerControlCode;
  defaultTitle: string;
  remediationHint: string;
}

export const FINDING_CONTROL_MAP: Record<string, FindingControlMeta> = {
  // CTRL-ENC-TRANSIT
  TLS_UNAVAILABLE: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "TLS Endpoint Unavailable",
    remediationHint:
      "Enable HTTPS on port 443 with a valid certificate from a trusted certificate authority.",
  },
  TLS_UNTRUSTED_CERT: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Untrusted TLS Certificate",
    remediationHint:
      "Replace self-signed or incomplete certificates with a valid certificate chain signed by a publicly trusted CA.",
  },
  TLS_EXPIRED: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Expired TLS Certificate",
    remediationHint:
      "Renew and deploy the TLS certificate immediately and configure automated certificate renewal.",
  },
  TLS_EXPIRING_SOON: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "TLS Certificate Expiring Soon",
    remediationHint:
      "Renew the TLS certificate before expiration and automate renewal (e.g., via ACME).",
  },
  TLS_WEAK_PROTOCOL: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Weak TLS Protocol Version",
    remediationHint:
      "Disable SSLv3, TLSv1.0, and TLSv1.1 on the server and allow only TLSv1.2 and TLSv1.3.",
  },
  NO_HTTPS_REDIRECT: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Missing HTTP to HTTPS Redirect",
    remediationHint:
      "Configure the HTTP listener to respond with a 301/308 permanent redirect to the HTTPS equivalent.",
  },
  INSECURE_REDIRECT_HOP: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Insecure Redirect Downgrade Hop",
    remediationHint:
      "Ensure every hop in the redirect chain stays on HTTPS and never downgrades back to HTTP.",
  },
  HSTS_MISSING: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Missing Strict-Transport-Security Header",
    remediationHint:
      "Send Strict-Transport-Security with at least max-age=31536000; includeSubDomains over HTTPS.",
  },
  HSTS_WEAK: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Weak Strict-Transport-Security Max-Age",
    remediationHint:
      "Increase the HSTS max-age directive to at least 31536000 seconds (1 year).",
  },
  COOKIE_MISSING_SECURE: {
    controlCode: "CTRL-ENC-TRANSIT",
    defaultTitle: "Cookie Missing Secure Flag",
    remediationHint:
      "Add the Secure attribute to all cookies served over HTTPS so they are never sent in cleartext.",
  },

  // CTRL-WEB-HARDENING
  CSP_MISSING: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Missing Content-Security-Policy Header",
    remediationHint:
      "Define a strict Content-Security-Policy header restricting script, style, and resource origins.",
  },
  CSP_UNSAFE_DIRECTIVE: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Unsafe Content-Security-Policy Directive",
    remediationHint:
      "Remove wildcard (*), 'unsafe-inline', and 'unsafe-eval' from default-src and script-src; use nonces or hashes instead.",
  },
  XCTO_MISSING: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Missing X-Content-Type-Options Header",
    remediationHint:
      "Set X-Content-Type-Options: nosniff on all HTTP responses to prevent MIME-type sniffing.",
  },
  XFRAME_MISSING: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Missing Clickjacking Protection",
    remediationHint:
      "Set X-Frame-Options: DENY (or SAMEORIGIN) and/or a CSP frame-ancestors directive.",
  },
  REFERRER_POLICY_MISSING: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Missing Referrer-Policy Header",
    remediationHint:
      "Set Referrer-Policy to strict-origin-when-cross-origin or no-referrer to limit URL leakage.",
  },
  PERMISSIONS_POLICY_MISSING: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Missing Permissions-Policy Header",
    remediationHint:
      "Set a Permissions-Policy header disabling unnecessary browser features such as camera, microphone, and geolocation.",
  },
  COOKIE_MISSING_HTTPONLY: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Cookie Missing HttpOnly Flag",
    remediationHint:
      "Add the HttpOnly attribute to cookies that do not require client-side JavaScript access.",
  },
  COOKIE_MISSING_SAMESITE: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Cookie Missing SameSite Attribute",
    remediationHint:
      "Set SameSite=Lax or SameSite=Strict on cookies to mitigate cross-site request forgery.",
  },
  CORS_WILDCARD_CREDENTIALS: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Overly Permissive CORS With Credentials",
    remediationHint:
      "Replace Access-Control-Allow-Origin: * with an explicit origin allowlist when credentials are allowed.",
  },
  SERVER_BANNER_LEAK: {
    controlCode: "CTRL-WEB-HARDENING",
    defaultTitle: "Server Version Banner Disclosed",
    remediationHint:
      "Strip version details from the Server header and remove the X-Powered-By response header.",
  },

  // CTRL-DOMAIN-DNS
  DNS_RESOLUTION_FAILED: {
    controlCode: "CTRL-DOMAIN-DNS",
    defaultTitle: "DNS Resolution Failed",
    remediationHint:
      "Verify authoritative DNS records and domain delegation so the hostname resolves reliably.",
  },
  DMARC_MISSING: {
    controlCode: "CTRL-DOMAIN-DNS",
    defaultTitle: "Missing DMARC DNS Record",
    remediationHint:
      "Publish a _dmarc TXT record starting with v=DMARC1 to protect against email spoofing.",
  },
  DMARC_POLICY_NONE: {
    controlCode: "CTRL-DOMAIN-DNS",
    defaultTitle: "DMARC Policy Set to None",
    remediationHint:
      "Upgrade the DMARC policy from p=none to p=quarantine or p=reject after verifying legitimate senders.",
  },
  SPF_MISSING: {
    controlCode: "CTRL-DOMAIN-DNS",
    defaultTitle: "Missing SPF DNS Record",
    remediationHint:
      "Publish a TXT record starting with v=spf1 authorizing only approved mail servers.",
  },
  CAA_MISSING: {
    controlCode: "CTRL-DOMAIN-DNS",
    defaultTitle: "Missing CAA DNS Record",
    remediationHint:
      "Add DNS CAA records specifying which certificate authorities are permitted to issue certificates for the domain.",
  },

  // CTRL-NET-EXPOSURE
  EXPOSED_DB_PORT: {
    controlCode: "CTRL-NET-EXPOSURE",
    defaultTitle: "Exposed Database Port",
    remediationHint:
      "Restrict database ports (3306, 5432, 6379, 27017) from public access using firewall rules or private networking.",
  },
  EXPOSED_TELNET: {
    controlCode: "CTRL-NET-EXPOSURE",
    defaultTitle: "Exposed Telnet Port (23)",
    remediationHint:
      "Disable Telnet immediately and block port 23 externally; use SSH over a restricted management network instead.",
  },
  EXPOSED_RDP: {
    controlCode: "CTRL-NET-EXPOSURE",
    defaultTitle: "Exposed RDP Port (3389)",
    remediationHint:
      "Block port 3389 from the public internet and require VPN or zero-trust bastion access with MFA.",
  },
  EXPOSED_FTP: {
    controlCode: "CTRL-NET-EXPOSURE",
    defaultTitle: "Exposed FTP Port (21)",
    remediationHint:
      "Disable plaintext FTP and block port 21 externally; migrate file transfers to SFTP or FTPS.",
  },
  EXPOSED_SSH: {
    controlCode: "CTRL-NET-EXPOSURE",
    defaultTitle: "Exposed SSH Port (22)",
    remediationHint:
      "Restrict SSH port 22 to trusted IP ranges or VPN access, disable password auth, and enforce key-based login.",
  },
};

export function createFinding(
  findingType: string,
  severity: FindingSeverity,
  description: string,
  evidenceDetail: Record<string, unknown> = {}
): NormalizedFinding {
  const meta = FINDING_CONTROL_MAP[findingType];
  if (!meta) {
    throw new Error(`Unknown finding type: ${findingType}`);
  }

  return {
    findingType,
    controlCode: meta.controlCode,
    severity,
    title: meta.defaultTitle,
    description,
    remediationHint: meta.remediationHint,
    evidenceDetail,
  };
}
