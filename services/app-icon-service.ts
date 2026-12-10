import { Platform } from "react-native";
import {
  APP_ICON_IDS,
  type AppIconId,
  type AppIconSelection,
  type ChangeAppIconResult,
  changeAppIcon,
  normalizeIconName,
} from "./app-icon-core";

export { APP_ICON_IDS };
export type { AppIconId };

function isNative(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

/** Requests the icon and resolves ok only once the OS reports it as active. */
export async function setAppIcon(iconId: AppIconSelection | null): Promise<ChangeAppIconResult> {
  if (!isNative()) return { ok: true };
  try {
    const lib = await import("@mozzius/expo-dynamic-app-icon");
    return await changeAppIcon(
      {
        set: (name) => lib.setAppIcon(name as Parameters<typeof lib.setAppIcon>[0]),
        get: () => lib.getAppIcon(),
      },
      iconId ?? "default"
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
