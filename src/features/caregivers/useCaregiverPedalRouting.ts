import { useCallback, useEffect } from "react";
import type { CaregiverAlertTarget } from "../../shared/types";
import { isPedalFunctionKey, resolveCaregiverPedalTarget } from "./caregiverPedalBindings";

export function pedalRoutingSource(saved: {status:string;targets:CaregiverAlertTarget[];profileId?:string}|undefined, targets:CaregiverAlertTarget[], profileId?:string) {
  if (saved?.status === 'error') return [];
  // A paired profile remains authoritative, even when the programmer is closed.
  // Never resurrect a removed recipient from its cached copy on the PC.
  if (saved?.profileId) return saved.profileId === profileId ? targets : [];
  return saved?.status === 'present' ? saved.targets : targets;
}
export function useCaregiverPedalRouting(targets: CaregiverAlertTarget[], showToast: (message: string) => void, profileId?:string) {
  const resolve = useCallback(async (key: number) => {
    const desktop = window.maVoixDesktopApp;
    const saved = await desktop?.getPedalBindings?.();
    if (saved?.status === "error") throw Error("Impossible de lire les auxiliaires du programmateur. Rouvre le programmateur pour vérifier les associations.");
    return resolveCaregiverPedalTarget(pedalRoutingSource(saved,targets,profileId), key);
  }, [targets,profileId]);

  useEffect(() => {
    const desktop = window.maVoixDesktopApp;
    if (!desktop?.setPedalKeys) return;
    let active = true, busy = false, warned = false;
    const sync = async () => {
      if (busy) return;
      busy = true;
      try {
        const saved = await desktop.getPedalBindings?.();
        if (!active) return;
        const source = pedalRoutingSource(saved,targets,profileId);
        const keys = source.filter(t => t.enabled && isPedalFunctionKey(t.pedalKey) && resolveCaregiverPedalTarget(source, t.pedalKey)).map(t => t.pedalKey!);
        const result = await desktop.setPedalKeys!(keys);
        if (active && result.failed.length && !warned) { warned = true; showToast("Une commande de pédale est déjà utilisée par une autre application. La réception en arrière-plan est indisponible pour cette commande."); }
      } catch { if (active) await desktop.setPedalKeys!([]).catch(() => {}); }
      finally { busy = false; }
    };
    void sync(); const timer = window.setInterval(sync, 5000);
    return () => { active = false; window.clearInterval(timer); void desktop.setPedalKeys!([]).catch(() => {}); };
  }, [targets, showToast,profileId]);
  return resolve;
}
