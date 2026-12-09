import { usePublicAppConfigQuery } from "@/generated/gql-operations-generated";
import { useI18n } from "@/hooks/useI18n";
import { useSendCredentials } from "@/hooks/useSendCredentials";
import { useNavigationUtils } from "@/utils/navigation";
import { buildMagicCodeCurl, buildTokenCurl } from "@/utils/onboarding/curlBuilder";
import { BUCKET_PRESETS } from "@/config/bucketPresets";
import React from "react";
import { Linking, StyleSheet, View } from "react-native";
import { List } from "react-native-paper";
import CommandBlock from "./CommandBlock";

const DOCS_URL = "https://notifier-docs.zentik.app/docs/notifications";
const HOME_ASSISTANT_DOCS_URL =
  BUCKET_PRESETS.find((p) => p.name === "Homeassistant")?.docsUrl ?? DOCS_URL;

interface IntegrationRecipesProps {
  /** Called before leaving for an in-app screen, e.g. to close a modal. */
  onNavigate?: () => void;
  /** Explicit bucket/token override (onboarding knows them before the queries refresh). */
  bucketId?: string;
  token?: string | null;
}

/**
 * Integration recipes the app already documents or supports: cURL / HTTP,
 * Home Assistant, webhooks and ntfy / Gotify bridging.
 */
export default function IntegrationRecipes({
  onNavigate,
  bucketId,
  token,
}: IntegrationRecipesProps) {
  const { t } = useI18n();
  const nav = useNavigationUtils();
  const credentials = useSendCredentials();
  const { data: appConfig } = usePublicAppConfigQuery();
  const externalSystemsEnabled =
    appConfig?.publicAppConfig?.externalNotifySystemsEnabled ?? false;

  const resolvedBucketId = bucketId ?? credentials.bucket?.id ?? "";
  const resolvedToken = token ?? credentials.token;

  const go = (action: () => void) => () => {
    onNavigate?.();
    action();
  };

  return (
    <View style={styles.container}>
      <CommandBlock
        label={t("integrations.curl.title")}
        hint={t("integrations.curl.description")}
        command={buildTokenCurl({
          apiUrl: credentials.apiUrl,
          token: resolvedToken,
          bucketId: resolvedBucketId,
        })}
        copyLabel={t("firstNotification.copy")}
        copiedLabel={t("firstNotification.copied")}
      />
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

      <View style={styles.list}>
        <List.Item
          title={t("integrations.homeassistant.title")}
          description={t("integrations.homeassistant.description")}
          left={(p) => <List.Icon {...p} icon="home-assistant" />}
          right={(p) => <List.Icon {...p} icon="open-in-new" />}
          onPress={() => Linking.openURL(HOME_ASSISTANT_DOCS_URL)}
        />
        <List.Item
          title={t("integrations.webhooks.title")}
          description={t("integrations.webhooks.description")}
          left={(p) => <List.Icon {...p} icon="webhook" />}
          right={(p) => <List.Icon {...p} icon="chevron-right" />}
          onPress={go(nav.navigateToWebhooksSettings)}
        />
        {externalSystemsEnabled ? (
          <List.Item
            title={t("integrations.externalSystems.title")}
            description={t("integrations.externalSystems.description")}
            left={(p) => <List.Icon {...p} icon="server" />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={go(nav.navigateToExternalNotifySystemsSettings)}
          />
        ) : null}
        <List.Item
          title={t("integrations.docs")}
          left={(p) => <List.Icon {...p} icon="book-open-variant" />}
          right={(p) => <List.Icon {...p} icon="open-in-new" />}
          onPress={() => Linking.openURL(DOCS_URL)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 16, width: "100%" },
  list: { marginHorizontal: -8 },
});
