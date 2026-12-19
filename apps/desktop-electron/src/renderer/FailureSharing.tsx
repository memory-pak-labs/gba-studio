import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { manualDescription, manualDescriptionLimit, type AutomaticFailureKind, type FailureOffer, type FailureSharingPreferences } from "../shared/failureSharing";
import { useModalFocus } from "./useModalFocus";
import { useStudioToast } from "./studioToast";
import { useStudioUiText } from "./studioUiText";

const preferenceEvent = "gba-studio:failure-sharing-preference";
const automaticLabels = {
  build: "Enviar automaticamente as próximas falhas de compilação e exportação",
  runtime: "Enviar automaticamente travamentos e encerramentos inesperados"
} as const;
const unavailable = "Envio indisponível nesta instalação.";
const reportFields = "O relatório contém a etapa, o código de erro, a versão do editor, o sistema, a arquitetura e um identificador aleatório desta ocorrência.";
const preferenceError = "Não foi possível salvar a preferência de envio.";

function usePreferences() {
  const [preferences, setPreferences] = useState<FailureSharingPreferences | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void window.gbaStudio?.failureSharing?.preferences().then(value => {
        if (active) setPreferences(value);
      }).catch(() => { if (active) setPreferences(null); });
    };
    refresh();
    window.addEventListener(preferenceEvent, refresh);
    return () => { active = false; window.removeEventListener(preferenceEvent, refresh); };
  }, []);
  return preferences;
}

async function saveAutomatic(enabled: boolean, kind: AutomaticFailureKind) {
  await window.gbaStudio.failureSharing.setAutomatic(enabled, kind);
  window.dispatchEvent(new Event(preferenceEvent));
}

export function PrivacySettings() {
  const ui = useStudioUiText();
  const preferences = usePreferences();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  return <section className="settings-continuous-section" id="settings-section-privacy">
    <div className="settings-section-hero">
      <span className="settings-section-badge" aria-hidden="true"><ShieldCheck size={20} /></span>
      <div className="settings-section-hero-copy"><strong>{ui("Privacidade")}</strong><span>{ui("Relatórios de falhas")}</span></div>
    </div>
    <article className="settings-section-card active failure-privacy-card">
      {(["build", "runtime"] as const).map(kind => <label key={kind}>
        <input type="checkbox" checked={(kind === "build" ? preferences?.automatic : preferences?.runtimeAutomatic) ?? false}
          disabled={!preferences?.destination || saving}
          onChange={async event => {
            const enabled = event.currentTarget.checked;
            setSaving(true); setError(false);
            try { await saveAutomatic(enabled, kind); } catch { setError(true); } finally { setSaving(false); }
          }} /> {ui(automaticLabels[kind])}
      </label>)}
      <p>{ui(reportFields)}</p>
      <p>{preferences?.destination ? ui("Destino da equipe: {0}", {0: preferences.destination}) : ui(unavailable)}</p>
      {error && <p role="alert">{ui(preferenceError)}</p>}
    </article>
  </section>;
}

const runtimeMessages: Record<string, string> = {
  SESSION_INTERRUPTED: "O editor não conseguiu confirmar o encerramento da sessão anterior. Isso pode acontecer após um fechamento forçado ou uma queda de energia.",
  WINDOW_UNRESPONSIVE: "A janela do editor parou de responder.",
  RENDERER_OOM: "O processo da janela ficou sem memória.",
  RENDERER_CRASHED: "A janela do editor fechou inesperadamente.",
  RENDERER_KILLED: "O processo da janela foi encerrado pelo sistema ou por outra ação."
};

export function useReportProblem() {
  const { pushToast } = useStudioToast();
  return () => {
    const api = window.gbaStudio?.failureSharing;
    if (api) void api.reportProblem().then(opened => {
      if (!opened) pushToast(unavailable, {kind: "info"});
    }).catch(() => pushToast("Não foi possível abrir o relatório.", {kind: "error"}));
  };
}

function FailureDialog({ offer, onClose }: { offer: FailureOffer; onClose(): void }) {
  const ui = useStudioUiText();
  const { pushToast } = useStudioToast();
  const preferences = usePreferences();
  const [automatic, setAutomatic] = useState(false);
  const [description, setDescription] = useState("");
  const [descriptionSubmitted, setDescriptionSubmitted] = useState(false);
  const manual = offer.report.stage === "manual";
  const kind = offer.report.stage === "runtime" ? "runtime" : "build";
  const automaticAlreadyEnabled = kind === "runtime" ? preferences?.runtimeAutomatic : preferences?.automatic;
  const descriptionForReport = manualDescription(description);
  const hasInvalidDescription = manual && !!description.trim() && !descriptionForReport;
  const preview = descriptionForReport ? { ...offer.report, description: descriptionForReport } : offer.report;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(offer.deliveryFailed ? "O envio falhou. Você pode tentar novamente." : "");
  const surface = useRef<HTMLElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useModalFocus(surface, cancelButton);
  function dismiss() {
    if (busy) return;
    void window.gbaStudio.failureSharing.dismiss(offer.report.id).catch(() => {});
    onClose();
  }
  async function send() {
    setBusy(true); setError("");
    if (manual) setDescriptionSubmitted(true);
    try {
      if (!manual && automatic && !automaticAlreadyEnabled) await saveAutomatic(true, kind);
      if (await window.gbaStudio.failureSharing.send(offer.report.id, descriptionForReport || undefined)) {
        pushToast(ui("Relatório enviado."), {kind:"success"});
        onClose();
      } else setError("O envio falhou. Você pode tentar novamente.");
    } catch { setError("Não foi possível concluir o envio."); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop studio-dialog-backdrop">
    <section ref={surface} role="dialog" aria-modal="true" aria-labelledby="failure-sharing-title" tabIndex={-1}
      className="modal-card studio-dialog-card failure-sharing-dialog"
      onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); dismiss(); } }}>
      <h2 id="failure-sharing-title">{ui(manual ? "Reportar problema" : "Compartilhar relatório de falha?")}</h2>
      {offer.localMessage && <p>{offer.localMessage}</p>}
      <p>{ui(reportFields)}</p>
      {offer.report.stage === "runtime" && <p>{ui(runtimeMessages[offer.report.cause] ?? "A janela do editor fechou inesperadamente.")}</p>}
      {manual && <label className="failure-description">
        {ui("O que aconteceu?")}
        <textarea value={description} readOnly={descriptionSubmitted} disabled={busy} maxLength={manualDescriptionLimit} rows={4}
          placeholder={ui("Descreva o problema e como reproduzi-lo.")} onChange={event => setDescription(event.currentTarget.value)} />
        <small>{ui("Inclua só as informações que deseja compartilhar com a equipe.")}</small>
      </label>}
      <details><summary>{ui("Ver relatório")}</summary>
        <pre>{JSON.stringify(preview, null, 2)}</pre>
        {preferences?.destination && <p>{ui("Destino da equipe: {0}", {0: preferences.destination})}</p>}
      </details>
      {!manual && !automaticAlreadyEnabled && <label><input type="checkbox" checked={automatic} disabled={busy}
        onChange={event => setAutomatic(event.currentTarget.checked)} /> {ui(automaticLabels[kind])}</label>}
      {!manual && <p className="muted">{ui("Você pode alterar essa escolha em Ajustes → Privacidade.")}</p>}
      {hasInvalidDescription && <p role="alert">{ui("A descrição contém caracteres inválidos.")}</p>}
      {error && <p role="alert" className="field-validation-error">{ui(error)}</p>}
      <footer className="studio-dialog-actions">
        <button ref={cancelButton} type="button" onClick={dismiss} disabled={busy}>{ui("Agora não")}</button>
        <button type="button" className="primary-button" disabled={busy || !preferences?.destination || (manual && !descriptionForReport)} onClick={() => void send()}>
          {busy ? ui("Enviando…") : automatic ? ui("Enviar e ativar envio automático") : ui("Enviar desta vez")}
        </button>
      </footer>
    </section>
  </div>;
}

export function FailureSharingNotice() {
  const [offers, setOffers] = useState<FailureOffer[]>([]);
  useEffect(() => {
    const api = window.gbaStudio?.failureSharing;
    if (!api) return;
    const unsubscribe = api.onOffer(offer => {
      setOffers(current => current.some(item => item.report.id === offer.report.id) ? current : [...current, offer]);
    });
    void api.ready().catch(() => {});
    return unsubscribe;
  }, []);
  const offer = offers[0];
  return offer ? <FailureDialog key={offer.report.id} offer={offer}
    onClose={() => setOffers(current => current.filter(item => item.report.id !== offer.report.id))} /> : null;
}
