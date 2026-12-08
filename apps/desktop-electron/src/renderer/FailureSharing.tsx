import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { FailureOffer, FailureSharingPreferences } from "../shared/failureSharing";
import { useModalFocus } from "./useModalFocus";
import { useStudioToast } from "./studioToast";
import { useStudioUiText } from "./studioUiText";

const preferenceEvent = "gba-studio:failure-sharing-preference";
const automaticLabel = "Enviar automaticamente as próximas falhas de compilação e exportação";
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

async function saveAutomatic(enabled: boolean) {
  await window.gbaStudio.failureSharing.setAutomatic(enabled);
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
      <label><input type="checkbox" checked={preferences?.automatic ?? false} disabled={!preferences?.destination || saving}
        onChange={async event => {
          const enabled = event.currentTarget.checked;
          setSaving(true); setError(false);
          try { await saveAutomatic(enabled); } catch { setError(true); } finally { setSaving(false); }
        }} /> {ui(automaticLabel)}</label>
      <p>{ui(reportFields)}</p>
      <p>{preferences?.destination ? ui("Destino da equipe: {0}", {0: preferences.destination}) : ui("Envio indisponível nesta instalação.")}</p>
      {error && <p role="alert">{ui(preferenceError)}</p>}
    </article>
  </section>;
}

function FailureDialog({ offer, onClose }: { offer: FailureOffer; onClose(): void }) {
  const ui = useStudioUiText();
  const { pushToast } = useStudioToast();
  const preferences = usePreferences();
  const [automatic, setAutomatic] = useState(false);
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
    try {
      if (automatic && !preferences?.automatic) await saveAutomatic(true);
      if (await window.gbaStudio.failureSharing.send(offer.report.id)) {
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
      <h2 id="failure-sharing-title">{ui("Compartilhar relatório de falha?")}</h2>
      <p>{ui("Ajude a equipe do GBA Studio a investigar esta falha.")} {ui(reportFields)}</p>
      <details><summary>{ui("Ver relatório")}</summary>
        <pre>{JSON.stringify(offer.report, null, 2)}</pre>
        {preferences?.destination && <p>{ui("Destino da equipe: {0}", {0: preferences.destination})}</p>}
      </details>
      {!preferences?.automatic && <label><input type="checkbox" checked={automatic} disabled={busy}
        onChange={event => setAutomatic(event.currentTarget.checked)} /> {ui(automaticLabel)}</label>}
      <p className="muted">{ui("Você pode alterar essa escolha em Ajustes → Privacidade.")}</p>
      {error && <p role="alert" className="field-validation-error">{ui(error)}</p>}
      <footer className="studio-dialog-actions">
        <button ref={cancelButton} type="button" onClick={dismiss} disabled={busy}>{ui("Agora não")}</button>
        <button type="button" className="primary-button" disabled={busy || !preferences?.destination} onClick={() => void send()}>
          {busy ? ui("Enviando…") : automatic ? ui("Enviar e ativar envio automático") : ui("Enviar desta vez")}
        </button>
      </footer>
    </section>
  </div>;
}

export function FailureSharingNotice() {
  const [offers, setOffers] = useState<FailureOffer[]>([]);
  useEffect(() => window.gbaStudio?.failureSharing?.onOffer(offer => {
    setOffers(current => [...current, offer]);
  }), []);
  const offer = offers[0];
  return offer ? <FailureDialog key={offer.report.id} offer={offer}
    onClose={() => setOffers(current => current.filter(item => item.report.id !== offer.report.id))} /> : null;
}
