import net from "node:net";
import { createFinding, type NormalizedFinding } from "../controlMap";

export const PROBED_PORTS = [21, 22, 23, 3306, 5432, 6379, 27017, 3389] as const;

const DB_PORT_SERVICES = new Map<number, string>([
  [3306, "MySQL"],
  [5432, "PostgreSQL"],
  [6379, "Redis"],
  [27017, "MongoDB"],
]);

export function evaluatePorts(openPorts: number[]): NormalizedFinding[] {
  const findings: NormalizedFinding[] = [];
  const uniqueSorted = [...new Set(openPorts)].sort((a, b) => a - b);

  for (const port of uniqueSorted) {
    const dbService = DB_PORT_SERVICES.get(port);
    if (dbService) {
      findings.push(
        createFinding(
          "EXPOSED_DB_PORT",
          "critical",
          `Database port ${port} (${dbService}) is publicly reachable.`,
          { port, service: dbService }
        )
      );
      continue;
    }

    if (port === 23) {
      findings.push(
        createFinding(
          "EXPOSED_TELNET",
          "critical",
          "Unencrypted Telnet port 23 is publicly reachable.",
          { port, service: "Telnet" }
        )
      );
    } else if (port === 3389) {
      findings.push(
        createFinding(
          "EXPOSED_RDP",
          "high",
          "Remote Desktop Protocol (RDP) port 3389 is publicly reachable.",
          { port, service: "RDP" }
        )
      );
    } else if (port === 21) {
      findings.push(
        createFinding(
          "EXPOSED_FTP",
          "high",
          "Plaintext FTP port 21 is publicly reachable.",
          { port, service: "FTP" }
        )
      );
    } else if (port === 22) {
      findings.push(
        createFinding(
          "EXPOSED_SSH",
          "medium",
          "SSH port 22 is publicly reachable.",
          { port, service: "SSH" }
        )
      );
    }
  }

  return findings;
}

function probeSinglePort(
  pinnedIp: string,
  port: number,
  timeoutMs: number
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    let wallTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (isOpen: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      if (wallTimer) {
        clearTimeout(wallTimer);
        wallTimer = undefined;
      }
      socket.removeAllListeners();
      socket.on("error", () => {});
      if (!socket.destroyed) {
        socket.destroy();
      }
      resolve(isOpen);
    };

    wallTimer = setTimeout(() => finish(false), timeoutMs);
    wallTimer.unref?.();

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, pinnedIp);
  });
}

export async function probeExposedPorts(
  pinnedIp: string,
  timeoutMs = 2000
): Promise<number[]> {
  const results = await Promise.all(
    PROBED_PORTS.map(async (port) => ({
      port,
      open: await probeSinglePort(pinnedIp, port, timeoutMs),
    }))
  );

  return results.filter((r) => r.open).map((r) => r.port);
}
