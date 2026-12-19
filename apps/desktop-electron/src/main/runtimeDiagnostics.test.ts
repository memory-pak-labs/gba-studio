import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { RuntimeDiagnostics, rendererFailureCode } from "./runtimeDiagnostics.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true}); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "gbs-runtime-diagnostics-"));
  roots.push(root);
  let now = Date.UTC(2026, 11, 8);
  return {
    file: join(root, "session.json"),
    advance: (days: number) => { now += days * 86_400_000; },
    open: (editor = "0.1.0-rc.8") => new RuntimeDiagnostics(join(root, "session.json"),
      { editor, platform: "win32", arch: "x64" }, () => now)
  };
}

it("does not report a clean exit when the journal cannot be replaced, preserving an earlier freeze", () => {
  const { file, open } = fixture();
  const first = open();
  first.start();
  first.record("WINDOW_UNRESPONSIVE");
  first.healthy();
  const [freeze] = first.reports();
  mkdirSync(file + ".tmp");
  first.finish();
  first.finish(); // session-end followed by will-quit
  rmSync(file + ".tmp", { recursive: true });

  const next = open();
  next.start();
  expect(next.reports()).toEqual([freeze]);
  expect(existsSync(file + ".closed")).toBe(false);
  next.acknowledge(freeze.id);
  const afterCrash = open();
  afterCrash.start();
  expect(afterCrash.reports().map(r => r.cause)).toEqual(["SESSION_INTERRUPTED"]);
});

it("ignores an old clean exit receipt when a later session really was interrupted", () => {
  const { file, open } = fixture();
  const previous = open();
  previous.start();
  const id = JSON.parse(readFileSync(file, "utf8")).session.report.id;
  previous.finish();
  open().start();
  writeFileSync(file + ".closed", id);
  const next = open();
  next.start();
  expect(next.reports().map(r => r.cause)).toEqual(["SESSION_INTERRUPTED"]);
  expect(existsSync(file + ".closed")).toBe(false);
});

it("recovers a session interrupted without a known cause and preserves the original version", () => {
  const { open } = fixture();
  open().start();
  const next = open("0.1.0-rc.9");
  next.start();
  const [report] = next.reports();
  expect(report).toMatchObject({stage: "runtime", cause: "SESSION_INTERRUPTED", editor: "0.1.0-rc.8"});
  next.acknowledge(report.id);
  next.finish();
  const reopened = open();
  reopened.start();
  expect(reopened.reports()).toEqual([]);
});

it("persists a known freeze or renderer exit without also calling it an interrupted session", () => {
  const { open } = fixture();
  const first = open();
  first.start();
  first.record("WINDOW_UNRESPONSIVE");
  const next = open();
  next.start();
  expect(next.reports().map(report => report.cause)).toEqual(["WINDOW_UNRESPONSIVE"]);
  next.record("RENDERER_OOM");
  next.healthy();
  const reopened = open();
  reopened.start();
  expect(reopened.reports().map(report => report.cause)).toEqual(["WINDOW_UNRESPONSIVE", "RENDERER_OOM", "SESSION_INTERRUPTED"]);
});

it("forgets expired reports and retains only a bounded set of pending runtime events", () => {
  const { open, advance } = fixture();
  const first = open();
  first.start();
  for (let i = 0; i < 20; i++) first.record("RENDERER_CRASHED");
  expect(first.reports()).toHaveLength(8);
  advance(31);
  const next = open();
  next.start();
  expect(next.reports()).toEqual([]);
});
it("distinguishes a renderer crash from a kill, memory exhaustion, and a clean exit", () => {
  expect(rendererFailureCode("crashed")).toBe("RENDERER_CRASHED");
  expect(rendererFailureCode("killed")).toBe("RENDERER_KILLED");
  expect(rendererFailureCode("oom")).toBe("RENDERER_OOM");
  expect(rendererFailureCode("clean-exit")).toBeNull();
  expect(rendererFailureCode("launch-failed")).toBe("RENDERER_EXIT");
});
