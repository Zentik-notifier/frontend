import { useCallback, useEffect, useState } from "react";
import { Alert, Platform } from "react-native";
import { useI18n } from "@/hooks/useI18n";
import { settingsService } from "@/services/settings-service";
import {
  type AppIconId,
  setAppIcon,
  getAppIcon,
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
        const result = await setAppIcon(iconId);
        if (result.ok) {
          const toStore = iconId === "default" ? null : iconId;
          await settingsService.setAppIconId(toStore);
          setCurrentIconId(iconId);
        } else {
          console.warn(`[AppIcon] change to ${iconId} failed: ${result.reason}`);
          Alert.alert(t("appSettings.appIcon.errorTitle"), t("appSettings.appIcon.errorMessage"));
          setCurrentIconId(await getAppIcon());
        }
      } catch (error) {
        console.error("[AppIcon] unexpected failure", error);
        Alert.alert(t("appSettings.appIcon.errorTitle"), t("appSettings.appIcon.errorMessage"));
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
