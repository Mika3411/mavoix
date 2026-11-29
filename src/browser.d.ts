export {};

declare global {
  const __MA_VOIX_APP_VERSION__: string;

  interface Navigator {
    standalone?: boolean;
  }

  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{
      outcome: "accepted" | "dismissed";
      platform: string;
    }>;
  }

  interface Window {
    maVoixDesktopApp?: {
      isDesktopApp: boolean;
      platform: string;
      getPedalBindings?: () => Promise<{ status: "absent" | "present" | "error"; targets: import("./shared/types").CaregiverAlertTarget[]; profileId?: string }>;
      setPedalKeys?: (keys: number[]) => Promise<{ failed: number[] }>;
      onPedalPress?: (callback: (key: number) => void) => () => void;
    };
    webkitSpeechRecognition?: new () => SpeechRecognition;
    SpeechRecognition?: new () => SpeechRecognition;
  }

  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
    appinstalled: Event;
  }

  interface SpeechRecognitionEvent extends Event {
    results: SpeechRecognitionResultList;
  }

  interface SpeechRecognitionErrorEvent extends Event {
    error: string;
  }

  interface SpeechRecognition extends EventTarget {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onstart: (() => void) | null;
    onresult: ((event: SpeechRecognitionEvent) => void) | null;
    onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
    onend: (() => void) | null;
    start(): void;
    stop(): void;
  }

  var SpeechRecognition: {
    prototype: SpeechRecognition;
    new (): SpeechRecognition;
  };
}
