import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { officialLinks, officialLinksText, type OfficialLinkID } from "../shared/officialLinks";
import { welcomeIconURL } from "./brandingAssets";
import { useStudioI18n } from "./i18n";
import { officialBrandIcons } from "./officialBrandIcons";

function ChannelIcon({ id }: { id: OfficialLinkID }) {
  if (id === "site") return <img className="official-link-icon" alt="" src={welcomeIconURL} />;
  const { fill, path } = officialBrandIcons[id];
  return <svg className="official-link-icon" aria-hidden="true" viewBox="0 0 24 24">
    <path fill={fill} d={path} />
  </svg>;
}

export function OfficialLinks({ heading: Heading }: { heading: "h2" | "h3" }) {
  const { locale } = useStudioI18n();
  const text = officialLinksText(locale);
  const [failed, setFailed] = useState(false);

  async function open(id: OfficialLinkID) {
    setFailed(false);
    try {
      if (!await window.gbaStudio.openOfficialLink(id)) setFailed(true);
    } catch {
      setFailed(true);
    }
  }

  return <section className="official-links" aria-label={text.title}>
    <Heading>{text.title}</Heading>
    <div className="official-links-grid">
      {officialLinks.map(link => <button key={link.id} data-channel={link.id} type="button" title={link.url}
        onClick={() => void open(link.id)}>
        <ChannelIcon id={link.id} />
        <span>{link.id === "site" ? text.site : link.name}</span>
        <ArrowUpRight className="official-link-arrow" size={15} aria-hidden="true" />
      </button>)}
    </div>
    {failed && <p role="alert">{text.error}</p>}
  </section>;
}
