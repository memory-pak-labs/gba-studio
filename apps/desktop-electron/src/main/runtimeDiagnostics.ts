import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { runtimeFailureCodes, type FailureReport, type RuntimeFailureCode } from "../shared/failureSharing.js";
import { createFailureReport, type AppIdentity } from "./failureSharing.js";

interface Occurrence {
  report: FailureReport;
  recordedAt: number;
}

const retentionMs = 30 * 86_400_000;
const pendingLimit = 8;

type RendererFailureCode = Exclude<RuntimeFailureCode, "SESSION_INTERRUPTED">;

export function rendererFailureCode(reason: string): Exclude<RendererFailureCode, "WINDOW_UNRESPONSIVE"> | null {
  switch (reason) {
    case "clean-exit": return null;
    case "crashed": return "RENDERER_CRASHED";
    case "oom": return "RENDERER_OOM";
    case "killed": return "RENDERER_KILLED";
    default: return "RENDERER_EXIT";
  }
}

export class RuntimeDiagnostics {
  private pending: Occurrence[] = [];
  private session: Occurrence | null = null;
  private knownFailure = false;

  constructor(private readonly file: string, private readonly identity: AppIdentity, private readonly now = Date.now) {}

  start(): void {
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8"));
      if (saved.schema === 1) {
        this.pending = Array.isArray(saved.pending)
          ? saved.pending.slice(-pendingLimit).flatMap((value: unknown) => this.readOccurrence(value) ?? [])
          : [];
        const interrupted = this.readOccurrence(saved.session);
        if (interrupted?.report.cause === "SESSION_INTERRUPTED" && saved.knownFailure !== true &&
            !this.wasClosed(interrupted.report.id)) {
          this.pending.push(interrupted);
        }
      }
    } catch { /* A missing or unreadable record gives no evidence of an interruption. */ }
    this.session = this.occurrence("SESSION_INTERRUPTED");
    if (this.save()) {
      // Only retire the receipt once the previous session is no longer on disk.
      try { unlinkSync(this.file + ".closed"); } catch { /* Normally there is no receipt. */ }
    }
  }

  record(cause: RendererFailureCode): void {
    this.pending.push(this.occurrence(cause));
    this.knownFailure = true;
    this.save();
  }

  healthy(): void {
    if (!this.knownFailure) return;
    this.knownFailure = false;
    this.save();
  }

  finish(): void {
    const id = this.session?.report.id;
    this.session = null;
    if (this.save() || !id) return;
    // A locked journal must not turn a normal exit into a crash. Keep the pending
    // reports intact and acknowledge only this session, never a later one.
    try {
      writeFileSync(this.file + ".closed", id, { mode: 0o600, flag: "wx" });
    } catch { /* A previous receipt may still be needed if startup also failed to save. */ }
  }

  private wasClosed(id: string): boolean {
    try { return readFileSync(this.file + ".closed", "utf8") === id; }
    catch { return false; }
  }

  reports(): FailureReport[] { return this.pending.filter(item => this.fresh(item.recordedAt)).map(item => item.report); }

  acknowledge(id: string): void {
    this.pending = this.pending.filter(item => item.report.id !== id);
    this.save();
  }

  private occurrence(cause: RuntimeFailureCode): Occurrence {
    return { report: createFailureReport("runtime", cause, this.identity), recordedAt: this.now() };
  }

  private fresh(recordedAt: number): boolean {
    const age = this.now() - recordedAt;
    return age >= 0 && age < retentionMs;
  }

  private readOccurrence(value: unknown): Occurrence | null {
    const stored = value as Partial<Occurrence> | null;
    const report = stored?.report;
    const time = stored?.recordedAt;
    if (!report || report.stage !== "runtime" || report.schema !== 1 || !runtimeFailureCodes.some(code => code === report.cause) ||
        typeof time !== "number" || !this.fresh(time) || typeof report.id !== "string" ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(report.id)) return null;
    // Rebuild from the allowlist. A modified local file cannot add fields to the payload.
    return { report: createFailureReport("runtime", report.cause, report, report.id), recordedAt: time };
  }

  private save(): boolean {
    this.pending = this.pending.filter(item => this.fresh(item.recordedAt)).slice(-pendingLimit);
    try {
      writeFileSync(this.file + ".tmp", JSON.stringify({
        schema: 1, session: this.session, pending: this.pending, knownFailure: this.knownFailure
      }), { mode: 0o600 });
      renameSync(this.file + ".tmp", this.file);
      return true;
    } catch { return false; }
  }
}
