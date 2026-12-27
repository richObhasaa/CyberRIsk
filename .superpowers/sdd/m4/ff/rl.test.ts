import { expect, it } from "vitest";
import express from "@backend/node_modules/express";
import http from "http";
import { buildEmailRateLimiter, buildApiRateLimiter } from "@backend/src/middleware/rateLimit";
const B = "C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/";
it("real limiters behind Next's own proxy function", async () => {
  const { proxyRequest } = require(B + "frontend/node_modules/next/dist/server/lib/router-utils/proxy-request.js");
  const app = express(); app.use(express.json());
  app.post("/login", buildEmailRateLimiter("login", { skip: () => false }), (_q, r) => r.json({ ok: 1 }));
  app.get("/api", buildApiRateLimiter({ skip: () => false, limit: () => 4 }), (_q, r) => r.json({ ok: 1 }));
  const s = await new Promise<http.Server>((res) => { const x = app.listen(0, () => res(x)); });
  const px = await new Promise<http.Server>((res) => { const x = http.createServer((q, r) => proxyRequest(q, r, new URL("http://127.0.0.1:" + (s.address() as any).port + q.url))).listen(0, "127.0.0.1", () => res(x)); });
  const hit = (path: string, method: string, body?: any, headers: any = {}) => new Promise<number>((done) => {
    const r = http.request({ host: "127.0.0.1", port: (px.address() as any).port, path, method, headers: { "content-type": "application/json", ...headers } }, (res) => { res.resume(); res.on("end", () => done(res.statusCode!)); });
    if (body) r.write(JSON.stringify(body)); r.end();
  });
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) codes.push(await hit("/login", "POST", { email: "Victim@x.io" }));
  const other = await hit("/login", "POST", { email: "someone-else@x.io" });
  const tokenA: number[] = []; for (let i = 0; i < 5; i++) tokenA.push(await hit("/api", "GET", undefined, { authorization: "Bearer A" }));
  const tokenB = await hit("/api", "GET", undefined, { authorization: "Bearer B" });
  console.log("## login 11 tries same email", JSON.stringify(codes), "| other email", other);
  console.log("## api token A x5 (limit 4)", JSON.stringify(tokenA), "| token B", tokenB);
  expect(codes.slice(0, 10).every((c) => c === 200) && codes[10] === 429).toBe(true);
  expect(other).toBe(200); expect(tokenA[4]).toBe(429); expect(tokenB).toBe(200);
  s.close(); px.close();
});
