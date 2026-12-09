import { useI18n } from "@/hooks/useI18n";
import { AdvancedSection } from "@/utils/onboarding/onboardingFlow";
import React, { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Button, SegmentedButtons, Text, useTheme } from "react-native-paper";
import Step1 from "./Step1";
import Step2 from "./Step2";
import Step3 from "./Step3";

interface AdvancedScreenProps {
  section: AdvancedSection;
  onSelectSection: (section: AdvancedSection) => void;
  saving: boolean;
  failed: boolean;
  onBack: () => void;
  onSave: () => void;
}

/** Server URL / ntfy / Gotify, theme and retention: the former steps 1 to 3. */
const AdvancedScreen = memo(
  ({ section, onSelectSection, saving, failed, onBack, onSave }: AdvancedScreenProps) => {
    const theme = useTheme();
    const { t } = useI18n();

    return (
      <View style={styles.flex}>
        <View style={styles.tabs}>
          <SegmentedButtons
            value={section}
            onValueChange={(value) => onSelectSection(value as AdvancedSection)}
            buttons={[
              { value: "server", label: t("onboardingV3.advanced.server") },
              { value: "appearance", label: t("onboardingV3.advanced.appearance") },
              { value: "retention", label: t("onboardingV3.advanced.retention") },
            ]}
          />
        </View>
        <View style={styles.flex}>
          {section === "server" ? <Step1 /> : null}
          {section === "appearance" ? <Step2 /> : null}
          {section === "retention" ? <Step3 /> : null}
        </View>
        {failed ? (
          <Text variant="bodySmall" style={[styles.error, { color: theme.colors.error }]}>
            {t("onboardingV3.advanced.saveError")}
          </Text>
        ) : null}
        <View style={[styles.footer, { borderTopColor: theme.colors.outlineVariant }]}>
          <Button mode="outlined" onPress={onBack} disabled={saving} style={styles.flex}>
            {t("onboardingV3.back")}
          </Button>
          <Button
            mode="contained"
            onPress={onSave}
            loading={saving}
            disabled={saving}
            style={styles.flex}
          >
            {t("onboardingV3.advanced.save")}
          </Button>
        </View>
      </View>
    );
  }
);

AdvancedScreen.displayName = "AdvancedScreen";

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabs: { paddingHorizontal: 16, paddingTop: 12 },
  error: { paddingHorizontal: 16, paddingBottom: 4 },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});

export default AdvancedScreen;
