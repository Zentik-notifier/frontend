import { useAppLog } from "@/hooks/useAppLog";
import { useI18n } from "@/hooks/useI18n";
import { UsePushNotifications } from "@/hooks/usePushNotifications";
import { useSettings } from "@/hooks/useSettings";
import { settingsService } from "@/services/settings-service";
import React, { memo, useCallback, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";
import { Button, Modal, Portal, Text, useTheme } from "react-native-paper";
import AdvancedScreen from "./AdvancedScreen";
import DoneScreen from "./DoneScreen";
import { OnboardingProvider, useOnboarding } from "./OnboardingContext";
import SetupScreen from "./SetupScreen";
import { useOnboardingFlow } from "./useOnboardingFlow";

interface OnboardingModalProps {
  onClose: () => void;
  push: UsePushNotifications;
}

const OnboardingModalContent: React.FC<OnboardingModalProps> = memo(
  ({ onClose, push }) => {
    const theme = useTheme();
    const { t } = useI18n();
    const { logAppEvent } = useAppLog();
    const { completeOnboarding, skipOnboarding } = useSettings();
    const { applyAdvancedOptions } = useOnboarding();
    const {
      state,
      dispatch,
      credentials,
      reusedExisting,
      tokenFailed,
      provision,
      sendTest,
      retryAccount,
    } = useOnboardingFlow();
    const [savingAdvanced, setSavingAdvanced] = useState(false);
    const [advancedFailed, setAdvancedFailed] = useState(false);

    // Skipping is only ever an explicit press, and stays resumable from home.
    const handleSkip = useCallback(async () => {
      logAppEvent({
        event: "onboarding_skipped",
        level: "info",
        message: "User skipped onboarding",
        context: "OnboardingModal.handleSkip",
        data: { phase: state.phase },
      }).catch(() => {});
      await skipOnboarding();
      onClose();
    }, [onClose, skipOnboarding, logAppEvent, state.phase]);

    const handleFinish = useCallback(async () => {
      await completeOnboarding();
      logAppEvent({
        event: "onboarding_completed",
        level: "info",
        message: "Onboarding completed",
        context: "OnboardingModal.handleFinish",
      }).catch(() => {});
      onClose();
    }, [completeOnboarding, logAppEvent, onClose]);

    const handleSaveAdvanced = useCallback(async () => {
      setSavingAdvanced(true);
      setAdvancedFailed(false);
      try {
        const serverBefore = settingsService.getApiUrl();
        await applyAdvancedOptions();
        if (settingsService.getApiUrl() !== serverBefore) {
          // A different server owns a different account: ask it again before routing.
          retryAccount();
        } else {
          dispatch({ type: "CLOSE_ADVANCED" });
        }
      } catch {
        setAdvancedFailed(true);
      } finally {
        setSavingAdvanced(false);
      }
    }, [applyAdvancedOptions, dispatch, retryAccount]);

    // Android back is never an unstated close: it is the explicit skip (or finish when done).
    const handleBack = useCallback(() => {
      if (state.phase === "done") return handleFinish();
      if (state.phase === "advanced") return dispatch({ type: "CLOSE_ADVANCED" });
      return handleSkip();
    }, [state.phase, handleFinish, handleSkip, dispatch]);

    return (
      // A backdrop tap does nothing; Android back is the explicit skip.
      <Modal visible dismissable={false} dismissableBackButton onDismiss={handleBack}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={[styles.modalContent, { backgroundColor: theme.colors.background }]}
        >
          <View style={[styles.header, { borderBottomColor: theme.colors.outlineVariant }]}>
            <Text variant="titleLarge">{t("onboardingV3.title")}</Text>
            {state.phase !== "done" ? (
              <Button mode="text" onPress={handleSkip}>
                {t("onboardingV3.skipForNow")}
              </Button>
            ) : null}
          </View>

          <View style={styles.flex}>
            {state.phase === "loading" && state.resources === "failed" ? (
              <View style={styles.centerFill}>
                <Text variant="bodyMedium" style={styles.loadingText}>
                  {t("onboardingV3.loadError")}
                </Text>
                <Button mode="contained" icon="refresh" onPress={retryAccount}>
                  {t("onboardingV3.retry")}
                </Button>
              </View>
            ) : null}
            {state.phase === "loading" && state.resources !== "failed" ? (
              <View style={styles.centerFill}>
                <ActivityIndicator />
                <Text variant="bodyMedium" style={styles.loadingText}>
                  {t("onboardingV3.loading")}
                </Text>
              </View>
            ) : null}
            {state.phase === "setup" ? (
              <SetupScreen
                push={push}
                bucketName={state.bucketName}
                onChangeBucketName={(name) => dispatch({ type: "SET_BUCKET_NAME", name })}
                running={state.provisioning === "running"}
                failed={state.provisioning === "failed"}
                onCreate={provision}
                onOpenAdvanced={() => dispatch({ type: "OPEN_ADVANCED" })}
              />
            ) : null}
            {state.phase === "advanced" ? (
              <AdvancedScreen
                section={state.advancedSection}
                onSelectSection={(section) =>
                  dispatch({ type: "SELECT_ADVANCED_SECTION", section })
                }
                saving={savingAdvanced}
                failed={advancedFailed}
                onBack={() => dispatch({ type: "CLOSE_ADVANCED" })}
                onSave={handleSaveAdvanced}
              />
            ) : null}
            {state.phase === "done" ? (
              <DoneScreen
                push={push}
                credentials={credentials}
                reusedExisting={reusedExisting}
                tokenFailed={tokenFailed}
                test={state.test}
                onSendTest={() => credentials && sendTest(credentials.bucketId)}
                onNavigate={handleFinish}
              />
            ) : null}
          </View>

          {state.phase === "done" ? (
            <View style={[styles.footer, { borderTopColor: theme.colors.outlineVariant }]}>
              <Button
                mode="outlined"
                icon="tune"
                onPress={() => dispatch({ type: "OPEN_ADVANCED" })}
                style={styles.flex}
              >
                {t("onboardingV3.setup.advanced")}
              </Button>
              <Button mode="contained" onPress={handleFinish} style={styles.flex}>
                {t("onboardingV3.finish")}
              </Button>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>
    );
  }
);

OnboardingModalContent.displayName = "OnboardingModalContent";

const OnboardingModal: React.FC<OnboardingModalProps> = ({ onClose, push }) => (
  <Portal>
    <OnboardingProvider>
      <OnboardingModalContent onClose={onClose} push={push} />
    </OnboardingProvider>
  </Portal>
);

const styles = StyleSheet.create({
  modalContent: {
    margin: 20,
    borderRadius: 16,
    overflow: "hidden",
    ...Platform.select({
      web: { maxWidth: 600, maxHeight: 640, alignSelf: "center", width: "100%" },
      default: { height: "90%" },
    }),
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1 },
  centerFill: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  loadingText: { textAlign: "center" },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});

export default OnboardingModal;
