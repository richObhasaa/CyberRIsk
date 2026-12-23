import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { computeScanDiff, type DiffableFinding } from "../../src/engine/scan.diff";
import { AppError } from "../../src/middleware/errorHandler";
import {
  createPinnedLookup,
  isBlockedIp,
  pinnedFetch,
  resolveAndValidateUrl,
  type PinnedRequestFn,
} from "../../src/modules/scanner/ssrfGuard";

function createMockRequestFn(
  handler: (url: URL, options: Parameters<PinnedRequestFn>[1]) => {
    statusCode: number;
    headers?: Record<string, string | string[] | undefined>;
    chunks?: Buffer[];
  }
) {
  const calls: Array<{ url: URL; options: Parameters<PinnedRequestFn>[1] }> = [];
  const responses: IncomingMessage[] = [];

  const requestFn: PinnedRequestFn = (url, options, callback) => {
    calls.push({ url, options });
    const req = new EventEmitter() as ClientRequest;
    req.setTimeout = (() => req) as unknown as ClientRequest["setTimeout"];
    req.destroy = (() => req) as unknown as ClientRequest["destroy"];
    req.end = (() => {
      const result = handler(url, options);
      const res = new EventEmitter() as IncomingMessage;
      res.statusCode = result.statusCode;
      res.headers = result.headers ?? {};
      res.destroyed = false;
      res.readableEnded = false;
      res.destroy = (() => {
        res.destroyed = true;
        res.emit("close");
        return res;
      }) as unknown as IncomingMessage["destroy"];
      responses.push(res);

      queueMicrotask(() => {
        callback(res);
        for (const chunk of result.chunks ?? []) {
          if (res.destroyed) break;
          res.emit("data", chunk);
        }
        if (!res.destroyed) {
          res.readableEnded = true;
          res.emit("end");
        }
      });
      return req;
    }) as unknown as ClientRequest["end"];

    return req;
  };

  return { requestFn, calls, responses };
}

describe("isBlockedIp", () => {
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.254",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:7f00:1",
    "64:ff9b::169.254.169.254",
    "::7f00:1",
    "not-an-ip",
    "",
    "999.999.999.999",
    "0177.0.0.1",
    "fe80::1%eth0",
  ])("blocks %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each([
    "93.184.216.34",
    "1.1.1.1",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.0",
    "2606:2800:220:1:248:1893:25c8:1946",
    "::ffff:1.1.1.1",
  ])("allows public IP %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe("resolveAndValidateUrl", () => {
  it.each([
    "file:///etc/passwd",
    "ftp://example.com",
    "https://user:pass@example.com",
    "https://user@example.com",
    "http://[::ffff:169.254.169.254]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:8080/",
    "http://example.com/\nX-Injected: 1",
    "not a url",
  ])("rejects %s with 400 SSRF_BLOCKED", async (rawUrl) => {
    const dnsLookupFn = vi.fn();
    await expect(resolveAndValidateUrl(rawUrl, dnsLookupFn)).rejects.toMatchObject({
      name: "AppError",
      statusCode: 400,
      code: "SSRF_BLOCKED",
    });
    expect(dnsLookupFn).not.toHaveBeenCalled();
  });

  it("rejects hostname if ANY resolved IP is private", async () => {
    const dnsLookupFn = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ]);

    await expect(
      resolveAndValidateUrl("https://mixed.example.com/", dnsLookupFn)
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "SSRF_BLOCKED"
      );
    });
  });

  it("rejects hostname when DNS returns empty records", async () => {
    const dnsLookupFn = vi.fn(async () => []);
    await expect(
      resolveAndValidateUrl("https://empty.example.com/", dnsLookupFn)
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "SSRF_BLOCKED",
    });
  });

  it("rejects hostname when DNS lookup throws", async () => {
    const dnsLookupFn = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    await expect(
      resolveAndValidateUrl("https://missing.example.com/", dnsLookupFn)
    ).rejects.toMatchObject({
      name: "AppError",
      statusCode: 400,
      code: "SSRF_BLOCKED",
    });
  });

  it("prefers IPv4 when both public IPv4 and IPv6 records exist", async () => {
    const dnsLookupFn = vi.fn(async () => [
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
      { address: "93.184.216.34", family: 4 },
    ]);

    const resolved = await resolveAndValidateUrl("https://example.com/path", dnsLookupFn);
    expect(resolved.hostname).toBe("example.com");
    expect(resolved.pinnedIp).toBe("93.184.216.34");
    expect(resolved.family).toBe(4);
  });

  it("returns literal public IPv4/IPv6 without calling DNS", async () => {
    const dnsLookupFn = vi.fn();
    const v4 = await resolveAndValidateUrl("https://93.184.216.34/", dnsLookupFn);
    expect(v4.pinnedIp).toBe("93.184.216.34");
    expect(v4.family).toBe(4);

    const v6 = await resolveAndValidateUrl(
      "https://[2606:2800:220:1:248:1893:25c8:1946]/",
      dnsLookupFn
    );
    expect(v6.pinnedIp).toBe("2606:2800:220:1:248:1893:25c8:1946");
    expect(v6.family).toBe(6);
    expect(dnsLookupFn).not.toHaveBeenCalled();
  });
});

describe("createPinnedLookup", () => {
  it("supports both single-address and { all: true } Node 20 callback signatures", () => {
    const lookup = createPinnedLookup("93.184.216.34", 4);

    let singleResult: { err: unknown; address: unknown; family: unknown } | null = null;
    lookup("example.com", {}, (err, address, family) => {
      singleResult = { err, address, family };
    });
    expect(singleResult).toEqual({ err: null, address: "93.184.216.34", family: 4 });

    let allResult: { err: unknown; address: unknown } | null = null;
    lookup("example.com", { all: true }, (err, address) => {
      allResult = { err, address };
    });
    expect(allResult).toEqual({
      err: null,
      address: [{ address: "93.184.216.34", family: 4 }],
    });
  });
});

describe("pinnedFetch", () => {
  it("aborts with 400 SSRF_BLOCKED on 302 redirect to metadata IP before connecting", async () => {
    const dnsLookupFn = vi.fn(async (hostname: string) => {
      if (hostname === "public.example.com") {
        return [{ address: "93.184.216.34", family: 4 }];
      }
      throw new Error(`Unexpected DNS lookup for ${hostname}`);
    });

    const { requestFn, calls } = createMockRequestFn(() => ({
      statusCode: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data/" },
    }));

    await expect(
      pinnedFetch("https://public.example.com/start", { dnsLookupFn, requestFn })
    ).rejects.toMatchObject({
      name: "AppError",
      statusCode: 400,
      code: "SSRF_BLOCKED",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url.href).toBe("https://public.example.com/start");
    expect(calls[0].options.headers).toMatchObject({
      "User-Agent": "Assetra-Security-Scanner/2.0",
    });
    expect(typeof calls[0].options.lookup).toBe("function");
  });

  it("follows safe relative redirects, records hops, and pins each hop IP", async () => {
    const dnsLookupFn = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
    const { requestFn, calls, responses } = createMockRequestFn((url) => {
      if (url.pathname === "/a") {
        return { statusCode: 301, headers: { Location: "/b" } };
      }
      return {
        statusCode: 200,
        headers: { "strict-transport-security": "max-age=31536000" },
        chunks: [Buffer.alloc(128 * 1024, "x")],
      };
    });

    const result = await pinnedFetch("https://example.com/a", { dnsLookupFn, requestFn });
    expect(result).toEqual({
      finalUrl: "https://example.com/b",
      statusCode: 200,
      headers: { "strict-transport-security": "max-age=31536000" },
      hops: ["https://example.com/a", "https://example.com/b"],
      pinnedIp: "93.184.216.34",
    });
    expect(calls).toHaveLength(2);
    expect(dnsLookupFn).toHaveBeenCalledTimes(2);
    expect(responses[0].destroyed).toBe(true);
    expect(responses[1].destroyed).toBe(true);
  });

  it.each([
    ["protocol-relative metadata redirect", "//169.254.169.254/"],
    ["file scheme redirect", "file:///etc/passwd"],
  ])("aborts with 400 SSRF_BLOCKED on %s", async (_label, location) => {
    const dnsLookupFn = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
    const { requestFn, calls } = createMockRequestFn(() => ({
      statusCode: 302,
      headers: { Location: location },
    }));

    await expect(
      pinnedFetch("https://public.example.com/start", { dnsLookupFn, requestFn })
    ).rejects.toMatchObject({
      name: "AppError",
      statusCode: 400,
      code: "SSRF_BLOCKED",
    });
    expect(calls).toHaveLength(1);
  });

  it("throws 400 TOO_MANY_REDIRECTS when hop count exceeds maxHops", async () => {
    const dnsLookupFn = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
    let count = 0;
    const { requestFn } = createMockRequestFn(() => {
      count += 1;
      return { statusCode: 307, headers: { Location: `/hop-${count}` } };
    });

    await expect(
      pinnedFetch("https://example.com/hop-0", {
        maxHops: 2,
        dnsLookupFn,
        requestFn,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "TOO_MANY_REDIRECTS",
    });
  });
});

describe("computeScanDiff", () => {
  const fHsts: DiffableFinding = {
    findingType: "missing_hsts",
    controlCode: "PR.DS-02",
    severity: "high",
    title: "Missing HSTS header",
  };
  const fCsp: DiffableFinding = {
    findingType: "missing_csp",
    controlCode: "PR.PT-01",
    severity: "medium",
    title: "Missing CSP header",
  };
  const fTls: DiffableFinding = {
    findingType: "weak_tls",
    controlCode: "PR.DS-02",
    severity: "critical",
    title: "Weak TLS version",
  };

  it("returns initial baseline diff when previous is null", () => {
    const currentFindings = [fHsts, fCsp];
    const diff = computeScanDiff({ score: 72, findings: currentFindings }, null);

    expect(diff).toEqual({
      diffFromScanId: null,
      scoreDelta: 0,
      newFindings: [fHsts, fCsp],
      resolvedFindings: [],
      unchangedCount: 0,
    });
    expect(diff.newFindings).not.toBe(currentFindings);
  });

  it("computes newFindings, resolvedFindings, unchangedCount, and scoreDelta", () => {
    const diff = computeScanDiff(
      { score: 85, findings: [fCsp, fTls] },
      { id: "scan-prev-1", score: 70, findings: [fHsts, fCsp] }
    );

    expect(diff).toEqual({
      diffFromScanId: "scan-prev-1",
      scoreDelta: 15,
      newFindings: [fTls],
      resolvedFindings: [fHsts],
      unchangedCount: 1,
    });
  });

  it("supports negative scoreDelta when posture worsens", () => {
    const diff = computeScanDiff(
      { score: 50, findings: [fHsts, fCsp, fTls] },
      { id: "scan-prev-2", score: 90, findings: [] }
    );

    expect(diff.scoreDelta).toBe(-40);
    expect(diff.newFindings).toHaveLength(3);
    expect(diff.resolvedFindings).toHaveLength(0);
    expect(diff.unchangedCount).toBe(0);
  });
});
