import { useI18n } from "@/hooks/useI18n";
import { UsePushNotifications } from "@/hooks/usePushNotifications";
import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Card, Icon, Text, useTheme } from "react-native-paper";

interface PushPrimerCardProps {
  push: Pick<UsePushNotifications, "acceptPushPrimer" | "deferPushPrimer">;
  /** One-line reminder instead of the full explanation (after "Not now"). */
  compact?: boolean;
}

/**
 * Soft prompt: says why Zentik wants notifications before the OS asks. The OS
 * prompt can only be answered once, so it must not fire on a cold login.
 */
export default function PushPrimerCard({ push, compact = false }: PushPrimerCardProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const enable = async () => {
    setBusy(true);
    try {
      await push.acceptPushPrimer();
    } finally {
      setBusy(false);
    }
  };

  if (compact) {
    return (
      <Card style={styles.card} mode="contained">
        <Card.Content style={styles.compactRow}>
          <Icon source="bell-off-outline" size={22} color={theme.colors.onSurfaceVariant} />
          <Text variant="bodyMedium" style={styles.flex}>
            {t("pushPrimer.bannerTitle")}
          </Text>
          <Button mode="contained-tonal" compact onPress={enable} loading={busy} disabled={busy}>
            {t("pushPrimer.bannerAction")}
          </Button>
        </Card.Content>
      </Card>
    );
  }

  return (
    <Card style={styles.card} mode="contained">
      <Card.Content style={styles.content}>
        <Icon source="bell-ring-outline" size={32} color={theme.colors.primary} />
        <Text variant="titleMedium">{t("pushPrimer.title")}</Text>
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
          {t("pushPrimer.description")}
        </Text>
        <View style={styles.actions}>
          <Button mode="contained" onPress={enable} loading={busy} disabled={busy}>
            {t("pushPrimer.enable")}
          </Button>
          <Button mode="text" onPress={() => push.deferPushPrimer()} disabled={busy}>
            {t("pushPrimer.notNow")}
          </Button>
        </View>
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginVertical: 4 },
  content: { gap: 8 },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  compactRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
});
