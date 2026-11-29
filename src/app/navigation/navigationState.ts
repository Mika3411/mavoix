const PAGES = [
  "communication", "reglages", "voix", "profil", "infos", "telechargement",
  "notice", "dictionnaire", "partage-aidant", "aidants",
];

export function readAppPage(value: unknown): string {
  return typeof value === "string" && PAGES.includes(value) ? value : "communication";
}
