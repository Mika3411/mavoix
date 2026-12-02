import type { Category, Profile } from "../../shared/types";
import { ensureProfile } from "../../shared/normalize";
import {
  importAbbreviationDictionary,
  readExportableAbbreviationDictionary,
  type StoredAbbreviationDictionary,
} from "../dictionary/textFormatting";
import { mergeById, type SyncItem } from "./deviceLink";

export const ABBREVIATIONS_ITEM = "abreviations";
export const PROFILE_ITEM = "profil";
export const VOICES_ITEM = "voix";
export const PEDAL_ITEM = "pedale";

export const ABBREVIATIONS_EVENT = "mavoix-abbreviations-synced";

export function mergeAbbreviations(local: StoredAbbreviationDictionary, remote: StoredAbbreviationDictionary): StoredAbbreviationDictionary {
  const custom = { ...(remote.custom || {}), ...(local.custom || {}) };
  const disabled = Array.from(new Set([...(local.disabled || []), ...(remote.disabled || [])])).filter((key) => !(key in custom));
  return { custom, disabled, plurals: { ...(remote.plurals || {}), ...(local.plurals || {}) } };
}

export function abbreviationsItem(): SyncItem<StoredAbbreviationDictionary> {
  return {
    name: ABBREVIATIONS_ITEM,
    onJoin: "merge",
    read: () => readExportableAbbreviationDictionary(),
    apply: (value) => {
      importAbbreviationDictionary(value);
      if (typeof window !== "undefined") window.dispatchEvent(new Event(ABBREVIATIONS_EVENT));
    },
    merge: mergeAbbreviations,
  };
}

/** Everything in the profile except recorded voices, which travel separately (they are heavy). */
export type SharedProfile = Omit<Profile, "audioMap">;

export function mergeProfiles(local: SharedProfile, remote: SharedProfile): SharedProfile {
  const categoryNames = new Set((local.categories || []).map((c) => c.name));
  return {
    ...remote,
    ...local,
    categories: [...(local.categories || []), ...(remote.categories || []).filter((c: Category) => !categoryNames.has(c.name))],
    phrases: mergeById(local.phrases, remote.phrases),
    caregiverAlertLinks: mergeById(local.caregiverAlertLinks, remote.caregiverAlertLinks),
    emergencyContacts: mergeById(local.emergencyContacts, remote.emergencyContacts),
  };
}

type ProfileAccess = {
  profileId: string;
  ready: () => boolean;
  getProfiles: () => Profile[];
  setProfiles: (update: (previous: Profile[]) => Profile[]) => void;
  onProfileArrived: (profileId: string) => void;
};

function upsert(access: ProfileAccess, change: (existing: Profile | undefined) => Profile) {
  const isNew = !access.getProfiles().some((p) => p.id === access.profileId);
  access.setProfiles((previous) => {
    const index = previous.findIndex((p) => p.id === access.profileId);
    if (index < 0) return [...previous, change(undefined)];
    return previous.map((p, i) => (i === index ? change(p) : p));
  });
  if (isNew) access.onProfileArrived(access.profileId);
}

export function profileItem(access: ProfileAccess): SyncItem<SharedProfile> {
  return {
    name: PROFILE_ITEM,
    onJoin: "remote",
    read: () => {
      if (!access.ready()) return undefined;
      const profile = access.getProfiles().find((p) => p.id === access.profileId);
      if (!profile) return null;
      const { audioMap: _ignored, ...shared } = profile;
      return shared;
    },
    apply: (value) =>
      upsert(access, (existing) => ensureProfile({ ...value, id: access.profileId, audioMap: existing?.audioMap || {} } as Profile)),
    merge: mergeProfiles,
  };
}

export function voicesItem(access: ProfileAccess): SyncItem<Record<string, string>> {
  return {
    name: VOICES_ITEM,
    onJoin: "remote",
    read: () => {
      if (!access.ready()) return undefined;
      const profile = access.getProfiles().find((p) => p.id === access.profileId);
      return profile ? profile.audioMap || {} : null;
    },
    apply: (value) =>
      upsert(access, (existing) =>
        existing ? { ...existing, audioMap: value || {} } : ensureProfile({ id: access.profileId, audioMap: value || {} } as Profile)
      ),
    merge: (local, remote) => ({ ...remote, ...local }),
  };
}
