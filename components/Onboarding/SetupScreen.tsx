import PushPrimerCard from "@/components/PushSetup/PushPrimerCard";
import { useI18n } from "@/hooks/useI18n";
import { UsePushNotifications } from "@/hooks/usePushNotifications";
import React, { memo } from "react";
import { Keyboard, ScrollView, StyleSheet, View } from "react-native";
import { Button, Icon, Text, TextInput, useTheme } from "react-native-paper";

interface SetupScreenProps {
  push: UsePushNotifications;
  bucketName: string;
  onChangeBucketName: (name: string) => void;
  running: boolean;
  failed: boolean;
  onCreate: () => void;
  onOpenAdvanced: () => void;
}

/** The one main screen: name a bucket, everything else is created for you. */
const SetupScreen = memo(
  ({
    push,
    bucketName,
    onChangeBucketName,
    running,
    failed,
    onCreate,
    onOpenAdvanced,
  }: SetupScreenProps) => {
    const theme = useTheme();
    const { t } = useI18n();

    return (
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Icon source="folder-plus" size={56} color={theme.colors.primary} />
        <Text variant="headlineSmall" style={styles.centered}>
          {t("onboardingV3.setup.title")}
        </Text>
        <Text
          variant="bodyMedium"
          style={[styles.centered, { color: theme.colors.onSurfaceVariant }]}
        >
          {t("onboardingV3.setup.description")}
        </Text>

        <TextInput
          mode="outlined"
          label={t("onboardingV3.setup.bucketNameLabel")}
          value={bucketName}
          onChangeText={onChangeBucketName}
          style={styles.fullWidth}
          disabled={running}
          returnKeyType="done"
          onSubmitEditing={() => Keyboard.dismiss()}
        />

        {push.needsPushPrimer && !push.pushPrimerDeferred ? (
          <View style={styles.fullWidth}>
            <PushPrimerCard push={push} />
          </View>
        ) : null}

        {failed ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.error }}>
            {t("onboardingV3.setup.error")}
          </Text>
        ) : null}

        <Button
          mode="contained"
          icon="check"
          onPress={onCreate}
          loading={running}
          disabled={running}
          style={styles.fullWidth}
        >
          {running
            ? t("onboardingV3.setup.creating")
            : t("onboardingV3.setup.create")}
        </Button>

        <Button mode="text" icon="tune" onPress={onOpenAdvanced} disabled={running}>
          {t("onboardingV3.setup.advanced")}
        </Button>
        <Text
          variant="bodySmall"
          style={[styles.centered, { color: theme.colors.onSurfaceVariant }]}
        >
          {t("onboardingV3.setup.advancedHint")}
        </Text>
      </ScrollView>
    );
  }
);

SetupScreen.displayName = "SetupScreen";

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 24, alignItems: "center", gap: 14 },
  centered: { textAlign: "center" },
  fullWidth: { width: "100%" },
});

export default SetupScreen;
