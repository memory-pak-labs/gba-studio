import { useId, type ReactNode } from "react";
import { gameplayScaleOptions, type GameplayScaleType } from "../shared/gameplayScaleProfiles";
import { normalizeRoomScaleProfile, type RoomScaleProfileID } from "../shared/roomScaleProfiles";
import { useStudioUiText } from "./studioUiText";

interface GameplayScaleFieldProps {
  sceneType: GameplayScaleType;
  profileId: RoomScaleProfileID | null;
  onProfileChange: (profile: RoomScaleProfileID) => void;
  creating?: boolean;
}

export function GameplayScaleField({ sceneType, profileId, onProfileChange, creating }: GameplayScaleFieldProps) {
  const ui = useStudioUiText();
  const helpId = useId();
  const { profiles } = gameplayScaleOptions(sceneType);
  return <>
    <label className={creating ? "room-name-prompt-field" : "room-scale-profile-select"}>
      <span>{ui("Perfil de escala")}</span>
      <select aria-describedby={helpId} value={profileId ?? ""} required={creating} onChange={event => {
        const id = normalizeRoomScaleProfile(event.currentTarget.value);
        if (id) onProfileChange(id);
      }}>
        <option value="" disabled>{ui("Escolha um perfil")}</option>
        {profiles.map(({ id, label, reference }) => <option key={id} value={id}>{ui(label)} · {reference.pixels} px</option>)}
      </select>
    </label>
    <small id={helpId} className="muted">
      {ui(profiles[0].reference.subject)}.
      {creating && profileId ? <> {ui(profiles[0].guidance)}</> : null}
    </small>
  </>;
}

export function GameplaySceneFraming({ preview, ...props }: GameplayScaleFieldProps & { preview: ReactNode }) {
  const ui = useStudioUiText();
  return <div className="room-scale-preview">
    <strong>{ui("Enquadramento da câmera")}</strong>
    <div className="room-scale-preview-stage">{preview}</div>
    <GameplayScaleField {...props} />
  </div>;
}
