import { useAppContext } from "@/contexts/AppContext";
import { useI18n } from "@/hooks/useI18n";
import { useSendCredentials } from "@/hooks/useSendCredentials";
import { useNavigationUtils } from "@/utils/navigation";
import { buildMagicCodeCurl, buildTokenCurl } from "@/utils/onboarding/curlBuilder";
import {
  normalizeOnboarding,
  resolveOnboardingStatus,
  shouldOfferResume,
} from "@/utils/onboarding/onboardingStatus";
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button, Icon, Text, useTheme } from "react-native-paper";
import CommandBlock from "./CommandBlock";

/**
 * Home empty state for an account with no notifications yet: a copyable
 * command with the user's own token and bucket, and a way back into setup.
 */
export default function FirstNotificationEmptyState() {
  const theme = useTheme();
  const { t } = useI18n();
  const nav = useNavigationUtils();
  const { userSettings, showOnboarding } = useAppContext();
  const credentials = useSendCredentials();

  const status = resolveOnboardingStatus(
    normalizeOnboarding(userSettings.settings.onboarding),
    credentials.resources
  );

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <Icon source="send-outline" size={48} color={theme.colors.primary} />
      <Text variant="titleLarge" style={styles.centered}>
        {t("firstNotification.title")}
      </Text>
      <Text
        variant="bodyMedium"
        style={[styles.centered, { color: theme.colors.onSurfaceVariant }]}
      >
        {t("firstNotification.description")}
      </Text>

      {credentials.bucket && credentials.token ? (
        <CommandBlock
          label={t("firstNotification.curlLabel")}
          command={buildTokenCurl({
            apiUrl: credentials.apiUrl,
            token: credentials.token,
            bucketId: credentials.bucket.id,
          })}
          copyLabel={t("firstNotification.copy")}
          copiedLabel={t("firstNotification.copied")}
        />
      ) : credentials.loaded ? (
        <Text
          variant="bodyMedium"
          style={[styles.centered, { color: theme.colors.onSurfaceVariant }]}
        >
          {t("firstNotification.noCredentials")}
        </Text>
      ) : null}

      {credentials.magicCode ? (
        <CommandBlock
          label={t("firstNotification.magicTitle")}
          hint={t("firstNotification.magicHint")}
          command={buildMagicCodeCurl({
            apiUrl: credentials.apiUrl,
            magicCode: credentials.magicCode,
          })}
          copyLabel={t("firstNotification.copy")}
          copiedLabel={t("firstNotification.copied")}
        />
      ) : null}

      <View style={styles.actions}>
        {shouldOfferResume(status) ? (
          <Button mode="contained" icon="play" onPress={showOnboarding}>
            {t("firstNotification.resume")}
          </Button>
        ) : null}
        <Button mode="text" icon="puzzle-outline" onPress={nav.navigateToIntegrations}>
          {t("firstNotification.moreIntegrations")}
        </Button>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, width: "100%" },
  content: { padding: 24, alignItems: "center", gap: 14 },
  centered: { textAlign: "center" },
  actions: { alignItems: "center", gap: 8 },
});
