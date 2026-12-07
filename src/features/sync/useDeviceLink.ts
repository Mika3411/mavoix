import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Profile } from "../../shared/types";
import { assignCaregiverPedalKeys } from "../caregivers/caregiverPedalBindings";
import { PEDAL_PAIRING_ENDPOINT, PedalPublisher, pedalSnapshot } from "../caregivers/pedalPairing";
import { DeviceLink, DeviceLinkError, type SyncItem } from "./deviceLink";
import { abbreviationsItem, PEDAL_ITEM, profileItem, voicesItem } from "./syncItems";
import { canProbeMaVoixMobileSilently, canUseMaVoixMobile, linkMaVoixMobile, type MobileLinkResult } from "../../shared/maVoixMobile";

const SYNC_EVERY_MS = 20000;
const AFTER_CHANGE_MS = 2500;
const MOBILE_CHECK_MS = 120000;

export type DeviceLinkState = {
  linked: boolean;
  profileName: string;
  code: string;
  status: string;
  /** Message about the code (how to use it, expiry, error): never replaced by the sync status. */
  notice: string;
  busy: boolean;
  ready: boolean;
  createCode: () => Promise<void>;
  join: (code: string) => Promise<boolean>;
  leave: () => Promise<void>;
  forgetEverywhere: () => Promise<void>;
  /** Ma Voix Mobile peut exister ici (ordinateur, pas l'app du téléphone). */
  mobileAvailable: boolean;
  linkMobile: () => Promise<void>;
};

type Options = {
  profiles: Profile[];
  setProfiles: (update: (previous: Profile[]) => Profile[]) => void;
  currentProfile: Profile;
  setCurrentProfileId: (id: string) => void;
  privateDataLoaded: boolean;
  showToast?: (message: string) => void;
};

type PedalShare = { id: string; ownerToken: string; readerToken: string };

function pedalStorageKey(profileId: string) {
  return "mavoix-pedal-publisher-v1:" + profileId;
}
function readerStorageKey(profileId: string) {
  return "maVoixPedaleLecteur:" + profileId;
}

/** Shares the pedal relay credentials so that every linked device keeps the pedal programmer up to date. */
function pedalItem(profileId: string): SyncItem<PedalShare> {
  return {
    name: PEDAL_ITEM,
    onJoin: "remote",
    read: () => {
      try {
        const owner = JSON.parse(localStorage.getItem(pedalStorageKey(profileId)) || "null");
        const readerToken = localStorage.getItem(readerStorageKey(profileId)) || "";
        return owner && /^[a-f0-9]{64}$/.test(readerToken) ? { id: owner.id, ownerToken: owner.ownerToken, readerToken } : null;
      } catch {
        return null;
      }
    },
    apply: (value) => {
      if (!value || !/^[a-f0-9]{32}$/.test(value.id) || !/^[a-f0-9]{64}$/.test(value.ownerToken) || !/^[a-f0-9]{64}$/.test(value.readerToken)) return;
      localStorage.setItem(pedalStorageKey(profileId), JSON.stringify({ id: value.id, ownerToken: value.ownerToken }));
      localStorage.setItem(readerStorageKey(profileId), value.readerToken);
    },
    merge: (local) => local,
  };
}

/** Creates (or reuses) this profile's pedal relay and learns its reader token, so a single code also links the programmer. */
async function preparePedalShare(profile: Profile) {
  if (localStorage.getItem(readerStorageKey(profile.id))) return;
  const assigned = assignCaregiverPedalKeys(profile.caregiverAlertLinks || [], profile.caregiverPedalReservedKeys || []);
  const publisher = new PedalPublisher(profile.id, localStorage);
  const code = (await publisher.createCode(
    pedalSnapshot(profile.id, profile.firstName || profile.name || "Mon profil", assigned.links, assigned.reserved)
  )).replace("-", "");
  const response = await fetch(PEDAL_PAIRING_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "claim", code }),
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !/^[a-f0-9]{64}$/.test(result.readerToken)) throw Error("pedal");
  localStorage.setItem(readerStorageKey(profile.id), result.readerToken);
}

export function useDeviceLink({ profiles, setProfiles, currentProfile, setCurrentProfileId, privateDataLoaded, showToast }: Options): DeviceLinkState {
  const link = useMemo(() => {
    try {
      return new DeviceLink(localStorage);
    } catch {
      return null;
    }
  }, []);
  const [credential, setCredential] = useState(() => link?.credential || null);
  const [code, setCode] = useState("");
  const [codeLifetimeMs, setCodeLifetimeMs] = useState(30 * 60 * 1000);
  const [status, setStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const readyRef = useRef(privateDataLoaded);
  readyRef.current = privateDataLoaded;
  const toastRef = useRef(showToast);
  toastRef.current = showToast;

  const items = useMemo(() => {
    if (!credential) return [];
    const access = {
      profileId: credential.profileId,
      ready: () => readyRef.current,
      getProfiles: () => profilesRef.current,
      setProfiles,
      onProfileArrived: (id: string) => setCurrentProfileId(id),
    };
    return [profileItem(access), voicesItem(access), abbreviationsItem(), pedalItem(credential.profileId)] as SyncItem<any>[];
  }, [credential, setProfiles, setCurrentProfileId]);

  const runSync = useCallback(async () => {
    if (!link || !link.credential || !items.length) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const report = await link.sync(items);
      if (report.received.length) {
        toastRef.current?.("Profil mis à jour depuis un autre appareil.");
        window.setTimeout(() => void link.sync(items).catch(() => {}), 1500);
      }
      setStatus(`Relié. Dernière mise à jour à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.`);
    } catch (error) {
      if (error instanceof DeviceLinkError && error.code === "unlinked") {
        await link.leave();
        setCredential(null);
      }
      setStatus(error instanceof Error ? error.message : "Synchronisation en attente.");
    }
  }, [link, items]);

  // Regular check, plus a quick one when the device comes back to the app.
  useEffect(() => {
    if (!credential) return;
    const first = window.setTimeout(() => void runSync(), 800);
    const timer = window.setInterval(() => void runSync(), SYNC_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void runSync();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [credential, runSync]);

  // Send local edits shortly after they happen.
  const linkedProfile = credential ? profiles.find((p) => p.id === credential.profileId) : undefined;
  useEffect(() => {
    if (!credential || !privateDataLoaded) return;
    const timer = window.setTimeout(() => void runSync(), AFTER_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [linkedProfile, credential, privateDataLoaded, runSync]);

  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => {
      setCode("");
      setNotice(`Le code a expiré (il dure ${Math.round(codeLifetimeMs / 60000)} minutes). Appuie sur « Créer un code » pour en avoir un nouveau.`);
    }, codeLifetimeMs);
    return () => window.clearTimeout(timer);
  }, [code, codeLifetimeMs]);

  const createCode = useCallback(async () => {
    if (!link || busy) return;
    if (!privateDataLoaded) {
      setNotice("Déverrouille d'abord les données protégées de ce profil.");
      return;
    }
    setBusy(true);
    setCode("");
    setNotice("Création du code…");
    try {
      const profile = link.credential ? profilesRef.current.find((p) => p.id === link.credential!.profileId) || currentProfile : currentProfile;
      const created = await link.create(profile.id, profile.firstName || profile.name || "Mon profil");
      setCredential(created);
      await preparePedalShare(profile).catch(() => {
        /* The programmer can still use its own code from the auxiliaries page. */
      });
      const newItems = [
        profileItem({ profileId: created.profileId, ready: () => readyRef.current, getProfiles: () => profilesRef.current, setProfiles, onProfileArrived: setCurrentProfileId }),
        voicesItem({ profileId: created.profileId, ready: () => readyRef.current, getProfiles: () => profilesRef.current, setProfiles, onProfileArrived: setCurrentProfileId }),
        abbreviationsItem(),
        pedalItem(created.profileId),
      ] as SyncItem<any>[];
      await link.sync(newItems);
      const newCode = await link.createCode();
      setCodeLifetimeMs(link.codeLifetimeMs);
      setCode(newCode);
      const until = new Date(Date.now() + link.codeLifetimeMs).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
      setNotice(`Entre ce code sur l'autre appareil, dans Ma Voix Clavier, dans le programmateur de pédales ou dans Claude. Il marche jusqu'à ${until}, sur autant d'appareils que tu veux.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Code impossible à créer.");
    } finally {
      setBusy(false);
    }
  }, [link, busy, privateDataLoaded, currentProfile, setProfiles, setCurrentProfileId]);

  const join = useCallback(
    async (typed: string) => {
      if (!link || busy) return false;
      if (link.credential && !window.confirm("Cet appareil est déjà relié. Le relier à un autre profil ?")) return false;
      setBusy(true);
      setStatus("Connexion…");
      try {
        if (link.credential) await link.leave();
        const joined = await link.join(typed);
        setCredential(joined);
        setCode("");
        setNotice("");
        setStatus("Relié ! Récupération du profil…");
        return true;
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Liaison impossible.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [link, busy]
  );

  const leave = useCallback(async () => {
    if (!link) return;
    await link.leave();
    setCredential(null);
    setCode("");
    setNotice("");
    setStatus("Cet appareil n'est plus relié. Ses données restent sur l'appareil.");
  }, [link]);

  const forgetEverywhere = useCallback(async () => {
    if (!link || busy) return;
    setBusy(true);
    try {
      await link.forgetEverywhere();
      setCredential(null);
      setCode("");
      setNotice("");
      setStatus("Tous les appareils sont déliés et la copie chiffrée est effacée du serveur.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Impossible pour le moment.");
    } finally {
      setBusy(false);
    }
  }, [link, busy]);

  // Ma Voix Mobile (appli PC) : relié tout seul au même profil, sans code à taper.
  const mobileBusyRef = useRef(false);
  const tryLinkMobile = useCallback(
    async (manual: boolean): Promise<MobileLinkResult | null> => {
      if (!link || !link.credential || mobileBusyRef.current) return null;
      mobileBusyRef.current = true;
      try {
        return await linkMaVoixMobile({ groupId: link.credential.id, createCode: () => link.createCode(), manual });
      } finally {
        mobileBusyRef.current = false;
      }
    },
    [link]
  );

  useEffect(() => {
    if (!credential || !canUseMaVoixMobile()) return;
    let stopped = false;
    const check = async () => {
      if (stopped || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
      // Jamais la question « accès au réseau local » du navigateur sans geste de la personne.
      if (!(await canProbeMaVoixMobileSilently())) return;
      const result = await tryLinkMobile(false);
      if (!stopped && result?.status === "relie") toastRef.current?.("Ma Voix Mobile est relié à ce profil.");
    };
    const first = window.setTimeout(() => void check(), 3000);
    const timer = window.setInterval(() => void check(), MOBILE_CHECK_MS);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [credential, tryLinkMobile]);

  const linkMobile = useCallback(async () => {
    if (!link?.credential || busy) return;
    setBusy(true);
    setStatus("Recherche de Ma Voix Mobile sur cet ordinateur… (réponds « Autoriser » dans Ma Voix Mobile s'il le demande)");
    try {
      const result = await tryLinkMobile(true);
      const messages: Record<string, string> = {
        absent: "Ma Voix Mobile n'est pas ouvert sur cet ordinateur. Ouvre-le, puis réessaie.",
        refuse: "Ma Voix Mobile a refusé. Réessaie et réponds « Autoriser Ma Voix ».",
        deja: "Ma Voix Mobile est déjà relié à ce profil.",
        relie: "Ma Voix Mobile est relié à ce profil.",
        erreur: "Ma Voix Mobile n'a pas pu être relié" + (result?.error ? " : " + result.error : "."),
      };
      setStatus(result ? messages[result.status] || messages.erreur : "Une liaison est déjà en cours, réessaie dans un instant.");
    } finally {
      setBusy(false);
    }
  }, [link, busy, tryLinkMobile]);

  return {
    linked: Boolean(credential),
    profileName: credential?.profileName || "",
    code,
    status,
    notice,
    busy,
    ready: Boolean(link),
    createCode,
    join,
    leave,
    forgetEverywhere,
    mobileAvailable: canUseMaVoixMobile(),
    linkMobile,
  };
}
