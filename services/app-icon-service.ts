import { Platform } from "react-native";
import {
  APP_ICON_IDS,
  type AppIconId,
  type AppIconSelection,
  type ChangeAppIconResult,
  changeAppIcon,
  decideLaunchReconcile,
  normalizeIconName,
} from "./app-icon-core";
import { settingsService } from "./settings-service";

export { APP_ICON_IDS };
export type { AppIconId };

function isNative(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

/** Requests the icon and resolves ok only once the OS reports it as active. */
export async function setAppIcon(iconId: AppIconSelection | null): Promise<ChangeAppIconResult> {
  if (!isNative()) return { ok: true, confirmed: true };
  try {
    const lib = await import("@mozzius/expo-dynamic-app-icon");
    return await changeAppIcon(
      {
        set: (name) => lib.setAppIcon(name as Parameters<typeof lib.setAppIcon>[0]),
        get: () => lib.getAppIcon(),
      },
      iconId ?? "default",
      { platform: Platform.OS === "android" ? "android" : "ios" }
    );
  } catch (error) {
    console.error("[AppIcon] native module unavailable", error);
    return { ok: false, reason: "error" };
  }
}

/** The icon the OS reports as active. */
export async function getAppIcon(): Promise<AppIconSelection> {
  if (!isNative()) return "default";
  try {
    const { getAppIcon: getIcon } = await import("@mozzius/expo-dynamic-app-icon");
    return normalizeIconName(getIcon());
  } catch (error) {
    console.error("[AppIcon] readback failed", error);
    return "default";
  }
}

export async function storeAppIconId(iconId: AppIconSelection): Promise<void> {
  await settingsService.setAppIconId(iconId === "default" ? null : iconId);
}

/**
 * Launch-time reconcile of the stored id against the OS. Returns true when the
 * user must be told a previous change did not take effect (Android only).
 */
export async function reconcileAppIconOnLaunch(): Promise<boolean> {
  if (!isNative()) return false;
  const platform = Platform.OS === "android" ? "android" : "ios";
  const decision = decideLaunchReconcile({
    platform,
    stored: settingsService.getAppIconId(),
    os: await getAppIcon(),
  });
  if (decision.action === "apply") {
    console.warn(`[AppIcon] restoring stored icon ${decision.iconId} after reinstall`);
    const r = await setAppIcon(decision.iconId);
    if (!r.ok) await storeAppIconId(await getAppIcon());
    return false;
  }
  if (decision.action === "store") {
    console.warn(`[AppIcon] stored icon differs from the OS, using ${decision.value}`);
    await storeAppIconId(decision.value);
    return decision.notify;
  }
  return false;
}
