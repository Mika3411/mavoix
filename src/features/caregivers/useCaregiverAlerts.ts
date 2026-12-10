import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { InterventionAlarm } from "./interventionAlarm";
import { useCaregiverLinkRecovery } from "./useCaregiverLinkRecovery";
import { appendCaregiverPedalKey, assignCaregiverPedalKeys } from "./caregiverPedalBindings";
import { useCaregiverPedalRouting } from "./useCaregiverPedalRouting";
import { pedalSnapshot } from "./pedalPairing";
import { usePedalPairing } from "./usePedalPairing";
import { API_BASE, getCaregiverNetworkErrorMessage } from "../../services/config";
import {
  caregiverAccessFields,
  refreshCaregiverCryptoSettings,
  rememberCaregiverSealedWrites,
  sealForCaregiver,
} from "./caregiverCrypto";
import type { DownloadDevice } from "../updates/downloadDevice";
import type {
  CaregiverAlertTarget,
  Profile,
} from "../../shared/types";
import {
  createCaregiverAlertLink,
  ensureCaregiverAlertLinks,
} from "./caregiverLinks";

type UpdateCurrentProfile = (updater: (profile: Profile) => Profile) => void;

type UseCaregiverAlertsOptions = {
  privateDataLoaded: boolean;
  currentProfile: Profile;
  currentProfileId: string;
  downloadDevice: DownloadDevice;
  updateCurrentProfile: UpdateCurrentProfile;
  showToast: (message: string) => void;
};

type AddCaregiverAlertLinkOptions = {
  name?: string;
  select?: boolean;
};

function appendCaregiverAccessKey(url: URL, accessKey?: string) {
  if (accessKey) {
    url.searchParams.set("key", accessKey);
  }
}

function buildCaregiverAlertWebLink(channel: string, accessKey?: string, pedalKey?: number) {
  const url = new URL("/aidant-alerte", API_BASE);
  url.searchParams.set("channel", channel);
  appendCaregiverAccessKey(url, accessKey);
  appendCaregiverPedalKey(url, pedalKey);
  return url.href;
}

function buildCaregiverAlertAppLink(channel: string, accessKey?: string, pedalKey?: number) {
  const url = new URL("mavoix-aidant://open");
  url.searchParams.set("apiBase", API_BASE);
  url.searchParams.set("channel", channel);
  appendCaregiverAccessKey(url, accessKey);
  appendCaregiverPedalKey(url, pedalKey);
  return url.href;
}

function getCaregiverAlertErrorMessage(
  response: Response,
  data: { details?: string; error?: string }
) {
  if (response.status === 404) {
    return "Serveur d'alerte non déployé sur Render. Redéploie le backend, puis réessaie.";
  }

  return data?.details || data?.error || "Impossible d'envoyer l'alerte.";
}

export default function useCaregiverAlerts({
  privateDataLoaded,
  currentProfile: storedProfile,
  currentProfileId,
  downloadDevice,
  updateCurrentProfile: updateStoredProfile,
  showToast,
}: UseCaregiverAlertsOptions) {
  const { profile: currentProfile, updateProfile: updateCurrentProfile, ready, linksAvailable } =
    useCaregiverLinkRecovery(storedProfile, privateDataLoaded, updateStoredProfile, showToast);
  const pedalAssignments = useMemo(() => assignCaregiverPedalKeys(currentProfile.caregiverAlertLinks || [], currentProfile.caregiverPedalReservedKeys || []),
    [currentProfile.caregiverAlertLinks, currentProfile.caregiverPedalReservedKeys]);
  useEffect(() => {
    if (!ready) return;
    if (JSON.stringify(currentProfile.caregiverAlertLinks || []) === JSON.stringify(pedalAssignments.links) &&
        JSON.stringify(currentProfile.caregiverPedalReservedKeys || []) === JSON.stringify(pedalAssignments.reserved)) return;
    updateCurrentProfile(profile => {
      const assigned = assignCaregiverPedalKeys(profile.caregiverAlertLinks || [], profile.caregiverPedalReservedKeys || []);
      return { ...profile, caregiverAlertLinks: assigned.links, caregiverPedalReservedKeys: assigned.reserved };
    });
  }, [ready, pedalAssignments, currentProfile.caregiverAlertLinks, currentProfile.caregiverPedalReservedKeys, updateCurrentProfile]);
  const [caregiverAlertSending, setCaregiverAlertSending] = useState(false);
  const [alarmMachine]=useState(()=>{
    const machine=new InterventionAlarm();
    try {
      const saved=JSON.parse(sessionStorage.getItem('mavoix-intervention-state')||'null');
      if(saved&&Array.isArray(saved.active))for(const [key,id] of saved.active)if(typeof key==='string'&&typeof id==='string')machine.active.set(key,id);
      if(Number.isFinite(saved?.blockedUntil))machine.blockedUntil=saved.blockedUntil;
    }catch{/* The current session can still track interventions in memory. */}
    return machine;
  });
  const alarm=useRef(alarmMachine);
  // Learn once per start whether the server wants encrypted writes.
  useEffect(()=>{void refreshCaregiverCryptoSettings(API_BASE);},[]);
  const [blockedUntil,setBlockedUntil]=useState(alarmMachine.blockedUntil);
  const [,refreshAlarm]=useState(0);
  useEffect(()=>{
    if(blockedUntil<=Date.now())return;
    const timer=window.setInterval(()=>{refreshAlarm(v=>v+1);if(Date.now()>=blockedUntil)window.clearInterval(timer);},100);
    return ()=>window.clearInterval(timer);
  },[blockedUntil]);

  const caregiverAlertTargets = useMemo<CaregiverAlertTarget[]>(
    () =>
      (ready ? pedalAssignments.links : []).map((link) => ({
        ...link,
        alertLink: buildCaregiverAlertWebLink(link.channel, link.accessKey, link.pedalKey),
        appLink:
          downloadDevice === "android"
            ? buildCaregiverAlertAppLink(link.channel, link.accessKey, link.pedalKey)
            : "",
      })),
    [pedalAssignments.links, currentProfileId, downloadDevice, ready]
  );
  const pedalPairing = usePedalPairing(pedalSnapshot(currentProfileId,currentProfile.firstName || currentProfile.name || 'Mon profil',pedalAssignments.links,pedalAssignments.reserved),linksAvailable);
  const resolvePedalTarget = useCaregiverPedalRouting(caregiverAlertTargets, showToast, currentProfileId);

  const enabledCaregiverAlertTargets = useMemo(
    () => caregiverAlertTargets.filter((link) => link.enabled),
    [caregiverAlertTargets]
  );

  const selectedCaregiverAlertTargetId =
    currentProfile?.selectedCaregiverAlertLinkId || "";
  const selectedCaregiverAlertTarget = useMemo(
    () =>
      enabledCaregiverAlertTargets.find(
        (link) => link.id === selectedCaregiverAlertTargetId
      ) ||
      enabledCaregiverAlertTargets[0] ||
      null,
    [enabledCaregiverAlertTargets, selectedCaregiverAlertTargetId]
  );

  useEffect(() => {
    if (enabledCaregiverAlertTargets.length === 0) {
      return;
    }

    const selectedExists = enabledCaregiverAlertTargets.some(
      (link) => link.id === selectedCaregiverAlertTargetId
    );

    if (!selectedExists) {
      updateCurrentProfile((profile) => ({
        ...profile,
        selectedCaregiverAlertLinkId: enabledCaregiverAlertTargets[0].id,
      }));
    }
  }, [
    enabledCaregiverAlertTargets,
    selectedCaregiverAlertTargetId,
    updateCurrentProfile,
  ]);

  const selectCaregiverAlertTarget = useCallback(
    (linkId: string) => {
      updateCurrentProfile((profile) => ({
        ...profile,
        selectedCaregiverAlertLinkId: linkId,
      }));
    },
    [updateCurrentProfile]
  );

  const updateCaregiverAlertLink = useCallback(
    (
      linkId: string,
      patch: Partial<Pick<CaregiverAlertTarget, "name" | "enabled">>
    ) => {
      updateCurrentProfile((profile) => {
        const links = ensureCaregiverAlertLinks(
          profile.caregiverAlertLinks,
          profile.id,
          profile.caregiverPedalReservedKeys
        );

        return {
          ...profile,
          caregiverAlertLinks: links.map((link) =>
            link.id === linkId ? { ...link, ...patch } : link
          ),
        };
      });
    },
    [updateCurrentProfile]
  );

  const addCaregiverAlertLink = useCallback(
    (options: AddCaregiverAlertLinkOptions = {}) => {
      if (!ready) {
        showToast("Chargement des liens en cours. Réessaie dans un instant.");
        return "";
      }
      const existingLinks = currentProfile.caregiverAlertLinks || [];
      const caregiverName = String(options.name || "").trim();
      const createdLink = {
        ...createCaregiverAlertLink(existingLinks.length, currentProfileId),
        ...(caregiverName ? { name: caregiverName } : {}),
      };

      updateCurrentProfile((profile) => {
        const assigned = assignCaregiverPedalKeys([...(profile.caregiverAlertLinks || []), createdLink], profile.caregiverPedalReservedKeys || []);
        return {
          ...profile,
          caregiverAlertLinks: assigned.links,
          caregiverPedalReservedKeys: assigned.reserved,
          ...(options.select
            ? { selectedCaregiverAlertLinkId: createdLink.id }
            : {}),
        };
      });

      return createdLink.id;
    },
    [currentProfile?.caregiverAlertLinks, currentProfileId, updateCurrentProfile, ready, showToast]
  );

  const deleteCaregiverAlertLink = useCallback(
    (linkId: string) => {
      updateCurrentProfile((profile) => {
        const links = ensureCaregiverAlertLinks(
          profile.caregiverAlertLinks,
          profile.id,
          profile.caregiverPedalReservedKeys
        );

        if (links.length <= 1) {
          return profile;
        }

        return {
          ...profile,
          caregiverAlertLinks: links.filter((link) => link.id !== linkId),
          caregiverPedalReservedKeys: assignCaregiverPedalKeys(links, profile.caregiverPedalReservedKeys || []).reserved,
        };
      });
    },
    [updateCurrentProfile]
  );

  const regenerateCaregiverAlertLink = useCallback(
    (linkId: string) => {
      if (
        typeof window !== "undefined" &&
        !window.confirm(
          "Regénérer ce lien ? L'ancien lien aidant ne recevra plus les nouvelles alertes."
        )
      ) {
        return;
      }

      updateCurrentProfile((profile) => {
        const links = ensureCaregiverAlertLinks(
          profile.caregiverAlertLinks,
          profile.id,
          profile.caregiverPedalReservedKeys
        );

        return {
          ...profile,
          caregiverAlertLinks: links.map((link, index) => {
            if (link.id !== linkId) return link;

            const refreshedLink = createCaregiverAlertLink(index, profile.id);
            return {
              ...link,
              channel: refreshedLink.channel,
              accessKey: refreshedLink.accessKey,
            };
          }),
        };
      });
    },
    [updateCurrentProfile]
  );

  const copyCaregiverAlertLink = useCallback(
    async (linkId: string) => {
      const target = caregiverAlertTargets.find((link) => link.id === linkId);
      if (!target) return;

      try {
        await window.navigator.clipboard.writeText(target.alertLink || "");
        showToast(`Lien ${target.name || "aidant"} copié`);
      } catch {
        window.prompt("Lien du téléphone aidant", target.alertLink || "");
      }
    },
    [caregiverAlertTargets, showToast]
  );

  const sendToCaregiver = useCallback(async (target: CaregiverAlertTarget | null, pedal = false) => {
    if (alarm.current.busy || Date.now()<alarm.current.blockedUntil) return;

    if (!target || !target.enabled) {
      showToast(pedal ? "Aucun auxiliaire n'est associé à cette pédale." : "Choisis l'aidant à prévenir");
      return;
    }
    const key=currentProfileId+":"+target.channel;

    try {
      setCaregiverAlertSending(true);

      await alarm.current.click(key,async()=>{
      const { channel, accessKey } = target;
      const response = await fetch(`${API_BASE}/api/caregiver-alert`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          channel,
          ...caregiverAccessFields(channel, accessKey),
          profileName: await sealForCaregiver(
            channel,
            accessKey,
            currentProfile?.firstName || currentProfile?.name || ""
          ),
          message: await sealForCaregiver(channel, accessKey, "J'ai besoin de mon aidant."),
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await response.json().catch(() => ({}));
      rememberCaregiverSealedWrites(data);

      if (!response.ok) {
        throw new Error(getCaregiverAlertErrorMessage(response, data));
      }

      const deliveredTo = Number(data?.deliveredTo || 0);
      const caregiverName =
        target.name || "l'aidant sélectionné";

      if (deliveredTo > 0) {
        showToast(`Alarme envoyée à ${caregiverName}`);
      } else {
        showToast(`${caregiverName} n'est pas connecté`);
      }
      return data.alert?.id || "";
      },async(id)=>{
        const response=await fetch(`${API_BASE}/api/caregiver-alert/finish`,{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({channel:target.channel,...caregiverAccessFields(target.channel,target.accessKey),id}),
          signal:AbortSignal.timeout(20000),
        });
        const data=await response.json();
        if(!response.ok||!data.alert?.endedAt)throw Error(data.error||"La fin n’a pas été enregistrée. Réessaie.");
        showToast("Intervention terminée. Alarme bloquée pendant 3 secondes.");
      });
    } catch (error) {
      showToast(
        getCaregiverNetworkErrorMessage(
          error,
          "Impossible d'envoyer l'alerte aidant"
        )
      );
    } finally {
      setBlockedUntil(alarm.current.blockedUntil);
      try {sessionStorage.setItem('mavoix-intervention-state',JSON.stringify({active:[...alarm.current.active],blockedUntil:alarm.current.blockedUntil}));}catch{/* Keep the in-memory state if storage is unavailable. */}
      setCaregiverAlertSending(false);
    }
  }, [
    caregiverAlertSending,
    currentProfile?.firstName,
    currentProfile?.name,
    currentProfileId,
    enabledCaregiverAlertTargets.length,
    selectedCaregiverAlertTarget,
    showToast,
  ]);
  const sendCaregiverAlert = useCallback(() => sendToCaregiver(selectedCaregiverAlertTarget), [sendToCaregiver, selectedCaregiverAlertTarget]);
  const sendCaregiverPedalAlert = useCallback(async (functionKey: number) => {
    try { await sendToCaregiver(await resolvePedalTarget(functionKey), true); }
    catch (error) { showToast(error instanceof Error ? error.message : "Impossible de lire l'association de cette pédale."); }
  }, [resolvePedalTarget, sendToCaregiver, showToast]);

  return {
    pedalPairing,
    caregiverAlertSending,
    caregiverInterventionActive:!!selectedCaregiverAlertTarget&&alarm.current.active.has(currentProfileId+":"+selectedCaregiverAlertTarget.channel),
    caregiverAlarmCooldown:Math.max(0,Math.ceil((alarm.current.blockedUntil-Date.now())/1000)),
    caregiverAlertTargets,
    enabledCaregiverAlertTargets,
    selectedCaregiverAlertTarget,
    selectedCaregiverAlertTargetId,
    addCaregiverAlertLink,
    copyCaregiverAlertLink,
    deleteCaregiverAlertLink,
    regenerateCaregiverAlertLink,
    selectCaregiverAlertTarget,
    sendCaregiverAlert,
    sendCaregiverPedalAlert,
    updateCaregiverAlertLink,
  };
}
