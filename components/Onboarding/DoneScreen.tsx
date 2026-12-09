import IntegrationRecipes from "@/components/Integrations/IntegrationRecipes";
import PushPrimerCard from "@/components/PushSetup/PushPrimerCard";
import WebInstallCard, { isStandaloneWeb } from "@/components/PushSetup/WebInstallCard";
import { useI18n } from "@/hooks/useI18n";
import { UsePushNotifications } from "@/hooks/usePushNotifications";
import { settingsService } from "@/services/settings-service";
import { TestStatus } from "@/utils/onboarding/onboardingFlow";
import React, { memo } from "react";
import { ActivityIndicator, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Button, Icon, Text, useTheme } from "react-native-paper";
import { FlowCredentials } from "./useOnboardingFlow";

interface DoneScreenProps {
  push: UsePushNotifications;
  credentials: FlowCredentials | null;
  /** The account already had its bucket and token before this run. */
  reusedExisting: boolean;
  tokenFailed: boolean;
  test: TestStatus;
  onSendTest: () => void;
  /** Leaves for an in-app screen: the flow is done, the modal closes. */
  onNavigate: () => void;
}

/** Test notification plus "how to send": the only other screen of the default path. */
const DoneScreen = memo(
  ({
    push,
    credentials,
    reusedExisting,
    tokenFailed,
    test,
    onSendTest,
    onNavigate,
  }: DoneScreenProps) => {
    const theme = useTheme();
    const { t } = useI18n();

    const hasPushToken =
      !!push.deviceToken || !!settingsService.getAuthData().deviceToken;
    const showWebInstall =
      Platform.OS === "web" &&
      push.init &&
      !push.needsPushPrimer &&
      !hasPushToken &&
      !isStandaloneWeb();

    if (!credentials) {
      return (
        <View style={styles.centerFill}>
          <ActivityIndicator />
        </View>
      );
    }

    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <Icon source="check-circle" size={56} color={theme.colors.primary} />
        <Text variant="headlineSmall" style={styles.centered}>
          {t("onboardingV3.done.title")}
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.centered, { color: theme.colors.onSurfaceVariant }]}
        >
          {reusedExisting
            ? t("onboardingV3.done.reuseDescription")
            : t("onboardingV3.done.description", { bucket: credentials.bucketName })}
        </Text>

        {tokenFailed && !credentials.token ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.error }}>
            {t("onboardingV3.done.tokenError")}
          </Text>
        ) : null}

        {push.needsPushPrimer && !push.pushPrimerDeferred ? (
          <View style={styles.fullWidth}>
            <PushPrimerCard push={push} />
          </View>
        ) : null}
        {showWebInstall ? (
          <View style={styles.fullWidth}>
            <WebInstallCard />
          </View>
        ) : null}

        <Button
          mode="contained"
          icon="send"
          onPress={onSendTest}
          loading={test === "sending"}
          disabled={test === "sending"}
          style={styles.fullWidth}
        >
          {test === "sending"
            ? t("onboardingV3.done.testSending")
            : t("onboardingV3.done.testButton")}
        </Button>
        {test === "sent" ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.primary }}>
            {t("onboardingV3.done.testSent")}
          </Text>
        ) : null}
        {test === "failed" ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.error }}>
            {t("onboardingV3.done.testFailed")}
          </Text>
        ) : null}

        <Text variant="titleMedium" style={styles.sectionTitle}>
          {t("onboardingV3.done.howToSend")}
        </Text>
        <IntegrationRecipes
          onNavigate={onNavigate}
          bucketId={credentials.bucketId}
          token={credentials.token}
        />
      </ScrollView>
    );
  }
);

DoneScreen.displayName = "DoneScreen";

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 24, alignItems: "center", gap: 14 },
  centerFill: { flex: 1, alignItems: "center", justifyContent: "center" },
  centered: { textAlign: "center" },
  fullWidth: { width: "100%" },
  sectionTitle: { alignSelf: "flex-start", marginTop: 8 },
});

export default DoneScreen;
