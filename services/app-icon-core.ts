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

export type AppIconPlatform = "ios" | "android";

export type ChangeAppIconResult =
  | { ok: true; confirmed: boolean }
  | { ok: false; reason: "not-applied" | "error" };

export interface ChangeAppIconOptions {
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for the OS to report the new icon. */
  settleMs?: number;
  pollMs?: number;
  platform?: AppIconPlatform;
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
  const { sleep = defaultSleep, settleMs = 1500, pollMs = 150, platform = "ios" } = options;
  try {
    const result = await native.set(requested === "default" ? null : requested);
    if (result === false) return { ok: false, reason: "not-applied" };
    // Android: the library records the request in memory and applies it in
    // onPause (dropping it if the alias is missing), so a readback only echoes
    // the request. Nothing can be confirmed until the next launch.
    if (platform === "android") return { ok: true, confirmed: false };
    for (let waited = 0; ; waited += pollMs) {
      if (normalizeIconName(native.get()) === requested) return { ok: true, confirmed: true };
      if (waited >= settleMs) return { ok: false, reason: "not-applied" };
      await sleep(pollMs);
    }
  } catch {
    return { ok: false, reason: "error" };
  }
}

export type LaunchReconcile =
  | { action: "none" }
  /** Overwrite the stored id with the OS value (null = default). */
  | { action: "store"; value: AppIconSelection; notify: boolean }
  /** iOS reinstall/restore only: re-request the stored icon once. */
  | { action: "apply"; iconId: AppIconId };

/**
 * Decides, once per launch, how the stored id and the OS-reported icon are
 * brought back in line. The OS is the truth, with one exception: an iOS
 * install that lost its icon (reinstall, restore) re-requests the stored one.
 * Never requests default (iOS 26.1) and never requests anything on Android
 * (setAppIcon backgrounds and kills the app: it would loop).
 */
export function decideLaunchReconcile(input: {
  platform: AppIconPlatform;
  stored: string | null | undefined;
  os: AppIconSelection;
}): LaunchReconcile {
  const stored = normalizeIconName(input.stored);
  if (stored === input.os) return { action: "none" };
  if (input.platform === "ios" && stored !== "default" && input.os === "default") {
    return { action: "apply", iconId: stored };
  }
  return { action: "store", value: input.os, notify: input.platform === "android" };
}
