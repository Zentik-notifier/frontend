import { useAppContext } from "@/contexts/AppContext";
import { useI18n } from "@/hooks/useI18n";
import { settingsService } from "@/services/settings-service";
import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Button, Card, Icon, Text, useTheme } from "react-native-paper";
import PushPrimerCard from "./PushPrimerCard";
import WebInstallCard, { isStandaloneWeb } from "./WebInstallCard";

/**
 * Inline banners above the home list: a failed device registration with a
 * retry, the push explainer while the OS prompt is held back, and the PWA
 * install steps for a web device that has no push token.
 */
export default function PushSetupBanners() {
  const theme = useTheme();
  const { t } = useI18n();
  const { push, isOnboardingOpen } = useAppContext();

  const hasPushToken =
    !!push.deviceToken || !!settingsService.getAuthData().deviceToken;
  const showWebInstall =
    Platform.OS === "web" &&
    push.init &&
    !push.needsPushPrimer &&
    !hasPushToken &&
    !isStandaloneWeb();
  const showPrimer = push.needsPushPrimer && !isOnboardingOpen;

  if (!push.registrationError && !showPrimer && !showWebInstall) return null;

  return (
    <View style={styles.container}>
      {push.registrationError ? (
        <Card style={{ backgroundColor: theme.colors.errorContainer }} mode="contained">
          <Card.Content style={styles.errorContent}>
            <View style={styles.errorHeader}>
              <Icon source="alert-circle" size={22} color={theme.colors.onErrorContainer} />
              <Text variant="titleSmall" style={{ color: theme.colors.onErrorContainer }}>
                {t("deviceRegistration.errorTitle")}
              </Text>
            </View>
            <Text variant="bodyMedium" style={{ color: theme.colors.onErrorContainer }}>
              {t("deviceRegistration.errorBody")}
            </Text>
            <View style={styles.actions}>
              <Button
                mode="contained"
                compact
                onPress={() => push.registerDevice()}
                loading={push.registeringDevice}
                disabled={push.registeringDevice}
              >
                {t("deviceRegistration.retry")}
              </Button>
              <Button mode="text" compact onPress={push.clearRegistrationError}>
                {t("deviceRegistration.dismiss")}
              </Button>
            </View>
          </Card.Content>
        </Card>
      ) : null}
      {showPrimer ? <PushPrimerCard push={push} compact={push.pushPrimerDeferred} /> : null}
      {showWebInstall ? <WebInstallCard /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 12, paddingTop: 8, gap: 8 },
  errorContent: { gap: 6 },
  errorHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  actions: { flexDirection: "row", gap: 8 },
});
