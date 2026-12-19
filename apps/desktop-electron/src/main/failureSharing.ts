import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { probableBuildCause } from "../shared/buildDiagnosticReport.js";
import { assetcInputCauses, exportBudgetCauses, type ExportBudgetCause, manualDescription, type AssetcInputCause, type AutomaticFailureKind, type BuildFailureStage, type FailureReport, type FailureStage } from "../shared/failureSharing.js";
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

export type FailureEvidence = Partial<Pick<EnginePackBuildResult, "ran" | "exitCode" | "stderr" | "stdout" | "error">> & {
  canceled?: boolean;
  assetcCause?: AssetcInputCause;
  exportCause?: ExportBudgetCause;
};
export type AppIdentity = { editor: string; platform: string; arch: string };

export function makeFailureReport(stage: BuildFailureStage, evidence: FailureEvidence, identity: AppIdentity): FailureReport | null {
  const processFailed = (stage === "build" || stage === "preflight") && (!evidence.ran || evidence.exitCode !== 0);
  if (evidence.canceled || (!evidence.error && !processFailed)) return null;
  const inputCause = assetcInputCauses.find(cause => cause === evidence.assetcCause);
  if (inputCause && (stage === "assetc" || stage === "export" || stage === "web-export")) {
    return createFailureReport("assetc", inputCause, identity);
  }
  const exportCause = exportBudgetCauses.find(cause => cause === evidence.exportCause);
  if (exportCause && (stage === "export" || stage === "web-export")) {
    return createFailureReport(stage, exportCause, identity);
  }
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
  return createFailureReport(actualStage, cause, identity);
}

export function createFailureReport(stage: FailureStage, cause: string, identity: AppIdentity, id: string = randomUUID()): FailureReport {
  return {
    schema: 1, id, stage, cause,
    editor: /^\d{1,5}(?:\.\d{1,5}){2}(?:-(?:alpha|beta|rc)\.\d{1,5})?$/.test(identity.editor) ? identity.editor : "unknown",
    platform: ["win32", "darwin", "linux"].includes(identity.platform) ? identity.platform : "unknown",
    arch: ["x64", "ia32", "arm64"].includes(identity.arch) ? identity.arch : "unknown"
  };
}

interface PendingReport {
  report: FailureReport;
  acknowledge?: () => void;
  localMessage?: string;
  offerable: boolean;
  deliveryFailed: boolean;
  description?: string;
}

export class FailureSharing {
  private automatic = { build: false, runtime: false };
  private readonly pending = new Map<string, PendingReport>();
  private readonly sending = new Map<string, Promise<boolean>>();
  private readonly automaticTransfers = { build: new Set<AbortController>(), runtime: new Set<AbortController>() };

  constructor(private readonly file: string, private readonly endpoint: string | null,
    private readonly offer: (report: FailureReport, deliveryFailed: boolean, localMessage?: string) => void,
    private readonly post: (url: string, init: RequestInit) => Promise<Response> = fetch) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (endpoint && saved.schema === 1 && saved.destination === endpoint) {
        this.automatic = { build: saved.automatic === true, runtime: saved.runtimeAutomatic === true };
      }
    } catch { /* First launch or unreadable preference: keep automatic sharing disabled. */ }
  }

  preferences() {
    return {
      automatic: this.automatic.build, runtimeAutomatic: this.automatic.runtime,
      destination: this.endpoint ? new URL(this.endpoint).origin : null
    };
  }

  setAutomatic(enabled: boolean, kind: AutomaticFailureKind = "build") {
    if ((kind !== "build" && kind !== "runtime") || typeof enabled !== "boolean" || (enabled && !this.endpoint)) {
      throw new Error("Invalid diagnostic preference");
    }
    if (enabled !== this.automatic[kind]) {
      const changed = { ...this.automatic, [kind]: enabled };
      writeFileSync(this.file + ".tmp", JSON.stringify({
        schema: 1, automatic: changed.build, runtimeAutomatic: changed.runtime, destination: this.endpoint
      }), {mode: 0o600});
      renameSync(this.file + ".tmp", this.file);
      this.automatic = changed;
      if (!enabled) for (const controller of this.automaticTransfers[kind]) controller.abort();
    }
    return this.preferences();
  }

  async capture(report: FailureReport, acknowledge?: () => void, localMessage?: string): Promise<boolean> {
    if (!this.endpoint || this.pending.has(report.id) || this.pending.size >= 16) return false;
    const item = { report, acknowledge, localMessage, offerable: false, deliveryFailed: false };
    this.pending.set(report.id, item);
    const kind = report.stage === "runtime" ? "runtime" : "build";
    const automatic = report.stage !== "manual" && this.automatic[kind];
    if (automatic && await this.transmit(item, undefined, kind)) return true;
    if (this.pending.has(report.id)) {
      item.deliveryFailed = automatic;
      item.offerable = true;
      this.offer(item.report, item.deliveryFailed, item.localMessage);
    }
    return true;
  }

  offerPending(): void {
    for (const item of this.pending.values()) if (item.offerable) this.offer(item.report, item.deliveryFailed, item.localMessage);
  }

  dismiss(id: string): void {
    const item = this.pending.get(id);
    this.pending.delete(id);
    item?.acknowledge?.();
  }

  async send(id: string, description?: unknown) {
    const item = this.pending.get(id);
    if (!item?.offerable) return false;
    const supplied = item.report.stage === "manual" ? manualDescription(description) : "";
    if (item.report.stage === "manual") {
      if (!supplied || (item.description !== undefined && item.description !== supplied)) return false;
      item.description = supplied;
    }
    return this.transmit(item, item.description);
  }

  private async transmit(item: PendingReport, description?: string, automatic?: AutomaticFailureKind): Promise<boolean> {
    const { report } = item;
    const existing = this.sending.get(report.id);
    if (existing) return existing;
    const endpoint = this.endpoint;
    if (!endpoint) return false;
    const controller = new AbortController();
    if (automatic) this.automaticTransfers[automatic].add(controller);
    const timeout = setTimeout(() => controller.abort(), 6000);
    const request = (async () => {
      try {
        const response = await this.post(endpoint, {
          method: "POST", redirect: "error", credentials: "omit", signal: controller.signal,
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify(description ? { ...report, description } : report)
        });
        if (response.status !== 204) return false;
        this.dismiss(report.id);
        return true;
      } catch { return false; }
    })();
    this.sending.set(report.id, request);
    try { return await request; }
    finally {
      clearTimeout(timeout);
      if (automatic) this.automaticTransfers[automatic].delete(controller);
      this.sending.delete(report.id);
    }
  }
}
