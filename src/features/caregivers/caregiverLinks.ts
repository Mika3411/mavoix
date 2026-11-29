import { generateId } from "../../data";
import type { CaregiverAlertLink } from "../../shared/types";
import { assignCaregiverPedalKeys } from "./caregiverPedalBindings";

const CAREGIVER_ALERT_CHANNEL_KEY = "maVoixCaregiverAlertChannel";
const CAREGIVER_ALERT_LEGACY_PROFILE_KEY =
  "maVoixCaregiverAlertChannelLegacyProfileId";

export function createCaregiverAlertChannel() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `alert-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 14)}`;
}

export function createCaregiverAccessKey() {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = "";
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  return `key-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 24)}`;
}

function sanitizeCaregiverAccessKey(value: unknown) {
  const key = typeof value === "string" ? value.trim() : "";
  return /^[a-zA-Z0-9_-]{22,160}$/.test(key) ? key : "";
}

function getCaregiverAlertChannelStorageKey(profileId: string) {
  return `${CAREGIVER_ALERT_CHANNEL_KEY}:${profileId || "default"}`;
}

function getLegacyCaregiverAlertChannelForProfile(profileId: string) {
  if (typeof window === "undefined") return "";

  const normalizedProfileId = profileId || "default";
  const profileStorageKey =
    getCaregiverAlertChannelStorageKey(normalizedProfileId);
  const savedChannel = window.localStorage.getItem(profileStorageKey);
  if (savedChannel) return savedChannel;

  const legacyChannel = window.localStorage.getItem(CAREGIVER_ALERT_CHANNEL_KEY);
  const legacyProfileId = window.localStorage.getItem(
    CAREGIVER_ALERT_LEGACY_PROFILE_KEY
  );

  if (legacyChannel && !legacyProfileId) {
    window.localStorage.setItem(profileStorageKey, legacyChannel);
    window.localStorage.setItem(
      CAREGIVER_ALERT_LEGACY_PROFILE_KEY,
      normalizedProfileId
    );
    return legacyChannel;
  }

  return "";
}

export function createCaregiverAlertLink(
  index = 0,
  profileId = ""
): CaregiverAlertLink {
  return {
    id: generateId(),
    name: index === 0 ? "Aidant principal" : `Aidant ${index + 1}`,
    channel:
      index === 0
        ? getLegacyCaregiverAlertChannelForProfile(profileId) ||
          createCaregiverAlertChannel()
        : createCaregiverAlertChannel(),
    accessKey: createCaregiverAccessKey(),
    enabled: true,
  };
}

export function ensureCaregiverAlertLink(
  link: Partial<CaregiverAlertLink> | undefined,
  index = 0,
  profileId = ""
): CaregiverAlertLink {
  const fallback = createCaregiverAlertLink(index, profileId);
  const existingChannel = String(link?.channel || "");
  const accessKey = sanitizeCaregiverAccessKey(link?.accessKey);

  return {
    id: link?.id || fallback.id,
    name: link?.name == null ? fallback.name : String(link.name),
    channel: existingChannel || fallback.channel,
    ...(accessKey || !existingChannel
      ? { accessKey: accessKey || fallback.accessKey }
      : {}),
    enabled: link?.enabled ?? true,
    ...(link?.pedalKey !== undefined ? { pedalKey: link.pedalKey } : {}),
  };
}

export function ensureCaregiverAlertLinks(
  links: Partial<CaregiverAlertLink>[] | undefined,
  profileId = "",
  reserved: number[] = []
): CaregiverAlertLink[] {
  if (Array.isArray(links) && links.length > 0) {
    return assignCaregiverPedalKeys(links.map((link, index) =>
      ensureCaregiverAlertLink(link, index, profileId)
    ), reserved).links;
  }

  return assignCaregiverPedalKeys([createCaregiverAlertLink(0, profileId)], reserved).links;
}
