import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { probableBuildCause } from "../shared/buildDiagnosticReport.js";
import type { FailureReport, FailureStage } from "../shared/failureSharing.js";
import type { EnginePackBuildResult } from "../shared/ipc.js";

export function diagnosticEndpoint(value: string | undefined, packaged: boolean): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    return url.protocol === "https:" || (!packaged && loopback && url.protocol === "http:") ? url.href : null;
  } catch { return null; }
}

export type FailureEvidence = Partial<Pick<EnginePackBuildResult, "ran" | "exitCode" | "stderr" | "stdout" | "error">> & { canceled?: boolean };
type AppIdentity = { editor: string; platform: string; arch: string };

export function makeFailureReport(stage: FailureStage, evidence: FailureEvidence, identity: AppIdentity): FailureReport | null {
  const processFailed = (stage === "build" || stage === "preflight") && (!evidence.ran || evidence.exitCode !== 0);
  if (evidence.canceled || (!evidence.error && !processFailed)) return null;
  const text = [evidence.stderr, evidence.error].filter(Boolean).join("\n");
  // execFile includes the failing invocation on its first line, including inside a Web export warning.
  const converterFailed = /Command failed:[^\r\n]*\s--export-project-json(?:\s|$)/i.test(text);
  const actualStage = (stage === "export" || stage === "web-export") && converterFailed ? "assetc" : stage;
  let cause = probableBuildCause({ ran: true, exitCode: null, ...evidence }).code;
  if (actualStage === "assetc" && /nao e PNG|PNG precisa ser nao entrelacado|assetc aceita PNG indexed|UnidentifiedImageError|cannot identify image file/i.test(text)) {
    cause = "INVALID_IMAGE";
  } else if (/\b(?:EACCES|EPERM|PermissionError)\b/.test(text)) {
    cause = "PERMISSION_DENIED";
  } else if (cause === "UNKNOWN" && /\b(?:ENOENT|FileNotFoundError)\b/.test(text)) {
    cause = "MISSING_INPUT";
  }
  return {
    schema: 1, id: randomUUID(), stage: actualStage, cause,
    editor: /^\d{1,5}(?:\.\d{1,5}){2}(?:-(?:alpha|beta|rc)\.\d{1,5})?$/.test(identity.editor) ? identity.editor : "unknown",
    platform: ["win32", "darwin", "linux"].includes(identity.platform) ? identity.platform : "unknown",
    arch: ["x64", "ia32", "arm64"].includes(identity.arch) ? identity.arch : "unknown"
  };
}

export class FailureSharing {
  private automatic = false;
  private readonly pending = new Map<string, FailureReport>();
  private readonly sending = new Map<string, Promise<boolean>>();
  private readonly automaticTransfers = new Set<AbortController>();

  constructor(private readonly file: string, private readonly endpoint: string | null,
    private readonly offer: (report: FailureReport, deliveryFailed: boolean) => void,
    private readonly post: (url: string, init: RequestInit) => Promise<Response> = fetch) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      this.automatic = Boolean(endpoint && saved.schema === 1 && saved.destination === endpoint && saved.automatic === true);
    } catch { /* First launch or unreadable preference: keep automatic sharing disabled. */ }
  }

  preferences() {
    return { automatic: this.automatic, destination: this.endpoint ? new URL(this.endpoint).origin : null };
  }

  setAutomatic(enabled: boolean) {
    if (typeof enabled !== "boolean" || (enabled && !this.endpoint)) throw new Error("Invalid diagnostic preference");
    if (enabled !== this.automatic) {
      writeFileSync(this.file + ".tmp", JSON.stringify({ schema: 1, automatic: enabled, destination: this.endpoint }), {mode: 0o600});
      renameSync(this.file + ".tmp", this.file);
      this.automatic = enabled;
      if (!enabled) for (const controller of this.automaticTransfers) controller.abort();
    }
    return this.preferences();
  }

  async capture(report: FailureReport) {
    if (!this.endpoint || this.pending.size >= 16) return;
    this.pending.set(report.id, report);
    const automatic = this.automatic;
    if (automatic && await this.transmit(report, true)) return;
    if (this.pending.has(report.id)) this.offer(report, automatic);
  }

  dismiss(id: string) { this.pending.delete(id); }

  async send(id: string) {
    const report = this.pending.get(id);
    return report ? this.transmit(report, false) : false;
  }

  private async transmit(report: FailureReport, automatic: boolean): Promise<boolean> {
    const existing = this.sending.get(report.id);
    if (existing) return existing;
    if (!this.endpoint) return false;
    const controller = new AbortController();
    if (automatic) this.automaticTransfers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 6000);
    const request = (async () => {
      try {
        const response = await this.post(this.endpoint!, {
          method: "POST", redirect: "error", credentials: "omit", signal: controller.signal,
          headers: {"Content-Type": "application/json"}, body: JSON.stringify(report)
        });
        if (response.status !== 204) return false;
        this.pending.delete(report.id);
        return true;
      } catch { return false; }
    })();
    this.sending.set(report.id, request);
    try { return await request; }
    finally {
      clearTimeout(timeout);
      this.automaticTransfers.delete(controller);
      this.sending.delete(report.id);
    }
  }
}
