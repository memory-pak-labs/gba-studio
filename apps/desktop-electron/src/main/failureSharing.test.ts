import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FailureSharing, createFailureReport, diagnosticEndpoint, makeFailureReport } from "./failureSharing.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, {recursive:true, force:true}); });
function setup() {
  const root = mkdtempSync(join(tmpdir(), "gbs-consent-"));
  roots.push(root);
  const file = join(root, "privacy.json");
  const post = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, {status:204}));
  const offered = vi.fn();
  const open = () => new FailureSharing(file, "https://example.test/v1/reports", offered, post);
  return { file, post, offered, open, service: open() };
}
const identity = { editor:"0.1.0-rc.8", platform:"win32", arch:"x64" };
function failure() {
  return makeFailureReport("export", {error:"Command failed: python assetc.py --export-project-json -o output\nC:\\Users\\Alice\\game.png: nao e PNG"}, identity)!;
}
it("offers only failed operations and creates a bounded shareable payload", () => {
  expect(makeFailureReport("build",{ran:true,exitCode:0},identity)).toBeNull();
  expect(makeFailureReport("export",{canceled:false},identity)).toBeNull();
  expect(makeFailureReport("export",{canceled:true,error:"cancel"},identity)).toBeNull();
  const report = failure();
  expect(report).toMatchObject({...identity,stage:"assetc",cause:"INVALID_IMAGE",schema:1});
  expect(Object.keys(report).sort()).toEqual(["arch","cause","editor","id","platform","schema","stage"]);
  expect(JSON.stringify(report)).not.toMatch(/Alice|game.png|Command failed/);
  expect(makeFailureReport("build",{ran:true,exitCode:1,stderr:"region EWRAM overflowed"},identity)?.cause).toBe("EWRAM_OVERFLOW");
  expect(makeFailureReport("build",{ran:false,exitCode:null,error:"bad"}, {...identity,editor:"0.1.0-private"})?.editor).toBe("unknown");
});
it("requires one-shot consent for each failure, and dismiss discards the offer", async () => {
  const {service, post, offered} = setup();
  const first = failure(), second = failure();
  const localMessage = 'Arquivo "privado.png"';
  await service.capture(first, undefined, localMessage);
  expect(offered).toHaveBeenCalledWith(first, false, localMessage);
  expect(post).not.toHaveBeenCalled();
  expect(await service.send(first.id)).toBe(true);
  expect(JSON.parse(String(post.mock.calls[0][1].body))).toEqual(first);
  expect(String(post.mock.calls[0][1].body)).not.toContain("privado.png");
  expect(post.mock.calls[0][1]).toMatchObject({redirect:"error",credentials:"omit"});
  await service.capture(second);
  service.dismiss(second.id);
  expect(await service.send(second.id)).toBe(false);
  expect(post).toHaveBeenCalledTimes(1);
});
it("persists explicit opt-in by destination, revokes it and fails closed for corrupt settings", async () => {
  const {service, open, file, offered, post} = setup();
  service.setAutomatic(true);
  await open().capture(failure());
  expect(post).toHaveBeenCalledTimes(1);
  expect(offered).not.toHaveBeenCalled();
  expect(new FailureSharing(file,"https://other.test/",offered,post).preferences().automatic).toBe(false);
  service.setAutomatic(false);
  await open().capture(failure());
  writeFileSync(file, "{");
  await open().capture(failure());
  expect(post).toHaveBeenCalledTimes(1);
  expect(offered).toHaveBeenCalledTimes(2);
});
it("retries the same occurrence after a failed auto-send and shares one in-flight request", async () => {
  const {service, post, offered} = setup();
  service.setAutomatic(true);
  post.mockResolvedValueOnce(new Response(null,{status:503}));
  const report = failure();
  await service.capture(report);
  expect(offered).toHaveBeenCalledWith(report, true, undefined);
  expect(await Promise.all([service.send(report.id),service.send(report.id)])).toEqual([true,true]);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
});
it("aborts an automatic transfer on revocation and requires fresh manual consent to retry", async () => {
  const { service, post, offered } = setup();
  post.mockImplementationOnce(async (_url, init) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")), {once:true});
  }));
  service.setAutomatic(true);
  const report = failure();
  const transfer = service.capture(report);
  service.setAutomatic(false);
  await transfer;
  expect(offered).toHaveBeenCalledWith(report, true, undefined);
  await service.capture(failure());
  expect(post).toHaveBeenCalledTimes(1);
  expect(await service.send(report.id)).toBe(true);
});
it("does not offer a transfer without a configured receiver", async () => {
  const { file, post, offered } = setup();
  const disabled = new FailureSharing(file, null, offered, post);
  await disabled.capture(failure());
  expect(disabled.preferences()).toEqual({destination:null, automatic:false, runtimeAutomatic:false});
  expect(() => disabled.setAutomatic(true)).toThrow();
  expect(offered).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});
it("accepts HTTPS in distributed builds and allows HTTP only on a development loopback", () => {
  expect(diagnosticEndpoint("http://127.0.0.1:8000/v1/reports",true)).toBeNull();
  expect(diagnosticEndpoint("http://127.0.0.1:8000/v1/reports",false)).toBeTruthy();
  for (const url of ["", "http://example.test/", "https://user:password@example.test/", "https://example.test/?secret=abc"]) expect(diagnosticEndpoint(url,false)).toBeNull();
});


it("keeps the previous compilation opt-in and treats runtime sharing as a new choice", async () => {
  const { file, open, post, offered } = setup();
  writeFileSync(file, JSON.stringify({schema: 1, automatic: true, destination: "https://example.test/v1/reports"}));
  const service = open();
  expect(service.preferences()).toMatchObject({automatic: true, runtimeAutomatic: false});
  await service.capture(failure());
  const runtime = createFailureReport("runtime", "RENDERER_CRASHED", identity);
  const acknowledged = vi.fn();
  await service.capture(runtime, acknowledged);
  expect(offered).toHaveBeenCalledWith(runtime, false, undefined);
  expect(post).toHaveBeenCalledTimes(1);
  service.setAutomatic(true, "runtime");
  service.setAutomatic(false, "build");
  expect(open().preferences()).toMatchObject({automatic: false, runtimeAutomatic: true});
  service.dismiss(runtime.id);
  expect(acknowledged).toHaveBeenCalledOnce();
});

it("sends user-written text only from a manual form with a valid explicit submission", async () => {
  const { service, post, offered } = setup();
  service.setAutomatic(true);
  service.setAutomatic(true, "runtime");
  const report = createFailureReport("manual", "USER_REPORTED", identity);
  await service.capture(report);
  expect(offered).toHaveBeenCalledWith(report, false, undefined);
  expect(post).not.toHaveBeenCalled();
  for (const invalid of ["", "x".repeat(401), "text\u0000", undefined]) {
    expect(await service.send(report.id, invalid)).toBe(false);
  }
  expect(await service.send(report.id, "  Falhou depois de abrir o editor. ")).toBe(true);
  expect(JSON.parse(String(post.mock.calls[0][1].body))).toEqual({...report, description: "Falhou depois de abrir o editor."});
  await service.capture(failure());
  expect(String(post.mock.calls[1][1].body)).not.toContain("description");
});


it("retries manual delivery with the identical description if the first receipt is lost", async () => {
  const { service, post } = setup();
  const report = createFailureReport("manual", "USER_REPORTED", identity);
  await service.capture(report);
  post.mockRejectedValueOnce(new Error("connection reset"));
  expect(await service.send(report.id, "Descrição inicial")).toBe(false);
  expect(await service.send(report.id, "Texto diferente")).toBe(false);
  expect(await service.send(report.id, "Descrição inicial")).toBe(true);
  expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
});
