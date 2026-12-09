import { useI18n } from "@/hooks/useI18n";
import { detectWebInstallGuide } from "@/utils/onboarding/pushPrimer";
import React, { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Card, Icon, Text, useTheme } from "react-native-paper";

/** True when the web app already runs as an installed PWA. */
export function isStandaloneWeb(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches)
  );
}

/** Platform-appropriate "install the PWA" steps for a web device without a push token. */
export default function WebInstallCard() {
  const theme = useTheme();
  const { t } = useI18n();
  const guide = useMemo(
    () =>
      detectWebInstallGuide(
        typeof navigator !== "undefined" ? navigator.userAgent : ""
      ),
    []
  );

  const steps = {
    "ios-safari": t("webInstall.ios"),
    "android-chrome": t("webInstall.android"),
    "desktop-chromium": t("webInstall.desktop"),
    generic: t("webInstall.generic"),
  }[guide];

  return (
    <Card style={styles.card} mode="contained">
      <Card.Content style={styles.content}>
        <Icon source="cellphone-arrow-down" size={28} color={theme.colors.primary} />
        <Text variant="titleMedium">{t("webInstall.title")}</Text>
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
          {t("webInstall.description")}
        </Text>
        <Text variant="bodyMedium">{steps}</Text>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginVertical: 4 },
  content: { gap: 8 },
});
