import { DEFAULT_APP_LOCALE } from "./appLocale.js";

// Only these identifiers cross the renderer-to-main boundary. URLs are never supplied by a project.
export const officialLinks = [
  { id: "site", name: "GBA Studio", url: "https://www.gbastudio.dev.br" },
  { id: "discord", name: "Discord", url: "https://discord.gg/cfxCkryC3" },
  { id: "reddit", name: "Reddit", url: "https://www.reddit.com/r/gbastudio/" },
  { id: "instagram", name: "Instagram", url: "https://www.instagram.com/gbastudiodev/" },
  { id: "youtube", name: "YouTube", url: "https://www.youtube.com/@gbastudiodev" },
  { id: "github", name: "GitHub", url: "https://github.com/memory-pak-labs/gba-studio" },
  { id: "itch", name: "itch.io", url: "https://matheusmelo.itch.io/gba-studio" },
  { id: "patreon", name: "Patreon", url: "https://www.patreon.com/gbastudio" }
] as const;

export type OfficialLinkID = typeof officialLinks[number]["id"];

// Shared by native Electron menus and React, including languages beyond the primary UI catalog.
function labels(title: string, menu: string, site: string, error: string) {
  return { title, menu, site, error };
}

const messages = {
  "pt-BR": labels("Comunidade e links oficiais", "Links oficiais", "Site oficial", "Não foi possível abrir o navegador."),
  "en-US": labels("Community and official links", "Official links", "Website", "Could not open the browser."),
  "es-ES": labels("Comunidad y enlaces oficiales", "Enlaces oficiales", "Sitio web", "No se pudo abrir el navegador."),
  "fr-FR": labels("Communauté et liens officiels", "Liens officiels", "Site officiel", "Impossible d’ouvrir le navigateur."),
  "hi-IN": labels("समुदाय और आधिकारिक लिंक", "आधिकारिक लिंक", "वेबसाइट", "ब्राउज़र नहीं खुल सका।"),
  "zh-CN": labels("社区与官方链接", "官方链接", "官方网站", "无法打开浏览器。"),
  "ar-SA": labels("المجتمع والروابط الرسمية", "الروابط الرسمية", "الموقع الرسمي", "تعذّر فتح المتصفح."),
  "ru-RU": labels("Сообщество и официальные ссылки", "Официальные ссылки", "Официальный сайт", "Не удалось открыть браузер."),
  "de-DE": labels("Community und offizielle Links", "Offizielle Links", "Website", "Der Browser konnte nicht geöffnet werden."),
  "ja-JP": labels("コミュニティと公式リンク", "公式リンク", "公式サイト", "ブラウザーを開けませんでした。"),
  "ko-KR": labels("커뮤니티 및 공식 링크", "공식 링크", "공식 웹사이트", "브라우저를 열 수 없습니다."),
  "it-IT": labels("Community e link ufficiali", "Link ufficiali", "Sito ufficiale", "Impossibile aprire il browser."),
  "pl-PL": labels("Społeczność i oficjalne linki", "Oficjalne linki", "Oficjalna strona", "Nie udało się otworzyć przeglądarki."),
  "nl-NL": labels("Community en officiële links", "Officiële links", "Website", "De browser kon niet worden geopend.")
};

export function officialLinksText(locale: string) {
  return Object.hasOwn(messages, locale) ? messages[locale as keyof typeof messages] : messages[DEFAULT_APP_LOCALE];
}
