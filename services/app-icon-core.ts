export const APP_ICON_IDS = [
  "default",
  "dark",
  "tintedLight",
  "tintedDark",
  "clearLight",
  "clearDark",
  "ntfy",
  "gotify",
  "zentikNtfy",
  "zentikGotify",
] as const;

export type AppIconId = (typeof APP_ICON_IDS)[number];
export type AppIconSelection = AppIconId | "default";

/** The native module surface the core needs; injected so specs need no native code. */
export interface AppIconNative {
  set(name: string | null): unknown;
  get(): string | null | undefined;
}

export type ChangeAppIconResult =
  | { ok: true }
  | { ok: false; reason: "not-applied" | "error" };

export interface ChangeAppIconOptions {
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for the OS to report the new icon. */
  settleMs?: number;
  pollMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function normalizeIconName(name: string | null | undefined): AppIconSelection {
  if (!name || name === "DEFAULT") return "default";
  return name as AppIconSelection;
}

/**
 * Asks the OS for an icon and reports success only when the OS reports it
 * back. The native call's own return value is the REQUESTED name on iOS (the
 * error is only printed), so it proves nothing; the readback is the truth.
 */
export async function changeAppIcon(
  native: AppIconNative,
  requested: AppIconSelection,
  options: ChangeAppIconOptions = {}
): Promise<ChangeAppIconResult> {
  const { sleep = defaultSleep, settleMs = 1500, pollMs = 150 } = options;
  try {
    const result = await native.set(requested === "default" ? null : requested);
    if (result === false) return { ok: false, reason: "not-applied" };
    for (let waited = 0; ; waited += pollMs) {
      if (normalizeIconName(native.get()) === requested) return { ok: true };
      if (waited >= settleMs) return { ok: false, reason: "not-applied" };
      await sleep(pollMs);
    }
  } catch {
    return { ok: false, reason: "error" };
  }
}
