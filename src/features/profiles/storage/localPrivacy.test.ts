import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureProfile } from "../../../shared/normalize";

beforeEach(() => {
  vi.resetModules();
  const store = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  }});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("saves new caregiver links across reloads while the old medical vault is unreadable", async () => {
  const originalStorage = await import("./localPrivacy");
  const original = ensureProfile({ id: "new-links", firstName: "Private data" });
  await originalStorage.persistLocalProfiles([original]);
  const oldVault = window.localStorage.getItem("maVoixPrivateProfilesVault");
  const publicData = window.localStorage.getItem("maVoixProfiles");
  window.localStorage.removeItem("maVoixLocalPrivacyKey");
  vi.resetModules();
  const storage = await import("./localPrivacy");
  await expect(storage.readPrivateProfiles()).rejects.toThrow();
  const replacement = ensureProfile({ id: original.id });
  replacement.caregiverAlertLinks![0].name = "Nouvel aidant";
  const newData = {
    caregiverAlertLinks: replacement.caregiverAlertLinks,
    selectedCaregiverAlertLinkId: replacement.caregiverAlertLinks![0].id,
  };
  await storage.persistCaregiverRecovery(original.id, newData);
  vi.resetModules();
  const reloaded = await import("./localPrivacy");
  expect(await reloaded.readCaregiverRecovery(original.id)).toEqual(newData);
  expect(await reloaded.readCaregiverRecovery("another-profile")).toBeNull();
  expect(window.localStorage.getItem("maVoixPrivateProfilesVault")).toBe(oldVault);
  expect(window.localStorage.getItem("maVoixProfiles")).toBe(publicData);
  await expect(reloaded.readPrivateProfiles()).rejects.toThrow();
});

it("recovers the legacy key when IndexedDB contains a different key", async () => {
  const storage = await import("./localPrivacy");
  const profile = ensureProfile({ id: "legacy-recovery", name: "Test" });
  await storage.persistLocalProfiles([profile]);
  const legacyKey = window.localStorage.getItem("maVoixLocalPrivacyKey");
  const wrongKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const request = (result: unknown) => {
    const req: any = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  Object.assign(window, { indexedDB: { open: () => request({
    close() {},
    transaction: () => ({ objectStore: () => ({ get: () => request(wrongKey) }) }),
  }) }});
  vi.resetModules();
  const reloaded = await import("./localPrivacy");
  const restored = await reloaded.readPrivateProfiles();
  expect(restored[0].caregiverAlertLinks).toEqual(profile.caregiverAlertLinks);
  expect(window.localStorage.getItem("maVoixLocalPrivacyKey")).toBe(legacyKey);
});

it("preserves an unreadable vault and does not generate a replacement key", async () => {
  const storage = await import("./localPrivacy");
  await storage.persistLocalProfiles([ensureProfile({ id: "missing-key" })]);
  const vault = window.localStorage.getItem("maVoixPrivateProfilesVault");
  const publicProfiles = window.localStorage.getItem("maVoixProfiles");
  window.localStorage.removeItem("maVoixLocalPrivacyKey");
  vi.resetModules();
  const reloaded = await import("./localPrivacy");
  await expect(reloaded.readPrivateProfiles()).rejects.toThrow("Les données sont conservées");
  expect(window.localStorage.getItem("maVoixLocalPrivacyKey")).toBeNull();
  expect(window.localStorage.getItem("maVoixPrivateProfilesVault")).toBe(vault);
  expect(window.localStorage.getItem("maVoixProfiles")).toBe(publicProfiles);
});

it("restores caregiver names, channels, access keys and selection after a reload", async () => {
  const storage = await import("./localPrivacy");
  const profile = ensureProfile({ id: "reload-profile", name: "Test" });
  profile.caregiverAlertLinks![0].name = "Aidant enregistré";
  profile.selectedCaregiverAlertLinkId = profile.caregiverAlertLinks![0].id;
  await storage.persistLocalProfiles([profile]);
  vi.resetModules();
  const reloaded = await import("./localPrivacy");
  const snapshot = reloaded.readLocalProfilesSnapshot([]);
  const restored = reloaded.mergePrivateProfileData(snapshot.profiles, await reloaded.readPrivateProfiles());
  expect(restored[0].caregiverAlertLinks).toEqual(profile.caregiverAlertLinks);
  expect(restored[0].selectedCaregiverAlertLinkId).toBe(profile.selectedCaregiverAlertLinkId);
});

it("does not let a slower earlier save overwrite the latest caregiver links", async () => {
  const storage = await import("./localPrivacy");
  const original = ensureProfile({ id: "race-profile", name: "Test" });
  await storage.persistLocalProfiles([original]);
  const latest = { ...original, caregiverAlertLinks: original.caregiverAlertLinks!.map(link => ({ ...link, name: "Nouveau nom" })) };
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  let release!: () => void;
  let started!: () => void;
  const firstStarted = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
    started();
    await gate;
    return encrypt(...args);
  });
  const first = storage.persistLocalProfiles([original]);
  await firstStarted;
  await storage.persistLocalProfiles([latest]);
  release();
  await first;
  const restored = await storage.readPrivateProfiles();
  expect(restored[0].caregiverAlertLinks).toEqual(latest.caregiverAlertLinks);
});
