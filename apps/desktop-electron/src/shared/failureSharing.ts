export type FailureStage = "build" | "export" | "web-export" | "assetc" | "preflight";

export interface FailureReport {
  schema: 1;
  id: string;
  stage: FailureStage;
  cause: string;
  editor: string;
  platform: string;
  arch: string;
}
export interface FailureSharingPreferences {
  destination: string | null;
  automatic: boolean;
}
export interface FailureOffer {
  report: FailureReport;
  deliveryFailed: boolean;
}
export interface FailureSharingAPI {
  preferences(): Promise<FailureSharingPreferences>;
  setAutomatic(enabled: boolean): Promise<FailureSharingPreferences>;
  send(id: string): Promise<boolean>;
  dismiss(id: string): Promise<void>;
  onOffer(listener: (offer: FailureOffer) => void): () => void;
}
