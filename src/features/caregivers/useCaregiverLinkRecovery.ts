import { useCallback, useEffect, useRef, useState } from "react";
import type { Profile } from "../../shared/types";
import {
  readCaregiverRecovery, persistCaregiverRecovery, type CaregiverRecoveryData,
} from "../profiles/storage/localPrivacy";

export function useCaregiverLinkRecovery(
  profile: Profile,
  privateDataLoaded: boolean,
  updateProfile: (updater: (profile: Profile) => Profile) => void,
  showToast: (message: string) => void
) {
  const [state, setState] = useState<{ id: string; data: CaregiverRecoveryData | null; loaded: boolean }>({
    id: profile.id, data: null, loaded: false,
  });
  const dataRef = useRef(state);
  useEffect(() => {
    let cancelled = false;
    const initial = { id: profile.id, data: null, loaded: false };
    dataRef.current = initial;
    setState(initial);
    readCaregiverRecovery(profile.id).catch(() => null).then(data => {
      if (cancelled) return;
      const next = { id: profile.id, data, loaded: true };
      dataRef.current = next;
      setState(next);
    });
    return () => { cancelled = true; };
  }, [profile.id]);

  const ready = state.id === profile.id && state.loaded;
  const data = state.id === profile.id ? state.data : null;
  const effectiveProfile = {
    ...profile,
    ...(data || (privateDataLoaded ? {} : { caregiverAlertLinks: [], selectedCaregiverAlertLinkId: "" })),
  };
  const update = useCallback((updater: (profile: Profile) => Profile) => {
    const current = dataRef.current;
    if (current.id !== profile.id || !current.loaded) return;
    if (privateDataLoaded && !current.data) {
      updateProfile(updater);
      return;
    }
    const next = updater({ ...profile, ...(current.data || { caregiverAlertLinks: [], selectedCaregiverAlertLinkId: "" }) });
    const data = {
      caregiverAlertLinks: next.caregiverAlertLinks,
      selectedCaregiverAlertLinkId: next.selectedCaregiverAlertLinkId,
      caregiverPedalReservedKeys: next.caregiverPedalReservedKeys,
    };
    const nextState = { id: profile.id, loaded: true, data };
    dataRef.current = nextState;
    setState(nextState);
    // Keep the main in-memory profile coherent, without saving its unreadable vault.
    updateProfile(base => ({ ...base, ...data }));
    void persistCaregiverRecovery(profile.id, data).catch(() => {
      showToast("Le nouveau lien n'a pas pu être sauvegardé sur cet appareil. Réessaie avant de fermer la page.");
    });
  }, [profile, privateDataLoaded, updateProfile, showToast]);

  return { profile: effectiveProfile, updateProfile: update, ready, linksAvailable: ready && (privateDataLoaded || data !== null) };
}
