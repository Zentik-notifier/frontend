import { useCallback, useEffect, useState } from "react";
import { Alert, Platform } from "react-native";
import { useI18n } from "@/hooks/useI18n";
import {
  type AppIconId,
  setAppIcon,
  getAppIcon,
  storeAppIconId,
  APP_ICON_IDS,
} from "@/services/app-icon-service";

const isNative = Platform.OS === "ios" || Platform.OS === "android";

export function useAppIcon() {
  const { t } = useI18n();
  // The OS is the source of truth; the stored setting is never shown.
  const [currentIconId, setCurrentIconId] = useState<AppIconId | "default">("default");
  const [loading, setLoading] = useState(false);
  const [iconIdBeingSet, setIconIdBeingSet] = useState<
    AppIconId | "default" | null
  >(null);

  useEffect(() => {
    if (!isNative) return;
    getAppIcon().then(setCurrentIconId);
  }, []);

  const selectIcon = useCallback(
    async (iconId: AppIconId | "default") => {
      if (!isNative) return;
      setIconIdBeingSet(iconId);
      setLoading(true);
      try {
        const android = Platform.OS === "android";
        // Android backgrounds and kills the app inside setAppIcon, racing any
        // later write: persist the choice first. The next launch compares it
        // with the OS and reports a change that did not take effect.
        if (android) await storeAppIconId(iconId);
        const result = await setAppIcon(iconId);
        if (result.ok) {
          if (!android) await storeAppIconId(iconId);
          setCurrentIconId(iconId);
        } else {
          console.warn(`[AppIcon] change to ${iconId} failed: ${result.reason}`);
          Alert.alert(t("appSettings.appIcon.errorTitle"), t("appSettings.appIcon.errorMessage"));
          const os = await getAppIcon();
          await storeAppIconId(os);
          setCurrentIconId(os);
        }
      } catch (error) {
        console.error("[AppIcon] unexpected failure", error);
        Alert.alert(t("appSettings.appIcon.errorTitle"), t("appSettings.appIcon.errorMessage"));
        // Android stored the choice before the call: sync it back to the OS so
        // the next launch does not report the same failure a second time.
        try {
          const os = await getAppIcon();
          await storeAppIconId(os);
          setCurrentIconId(os);
        } catch (syncError) {
          console.error("[AppIcon] could not sync the stored icon to the OS", syncError);
        }
      } finally {
        setLoading(false);
        setIconIdBeingSet(null);
      }
    },
    [t]
  );

  return {
    currentIconId,
    selectIcon,
    loading,
    iconIdBeingSet,
    availableIconIds: APP_ICON_IDS,
    isSupported: isNative,
  };
}
