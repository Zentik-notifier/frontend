import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
  useEffect,
  useMemo,
} from "react";
import {
  API_PREFIX,
  DateFormatStyle,
  MarkAsReadMode,
  settingsService,
} from "@/services/settings-service";
import { detectRetentionPreset } from "./utils";
import { useAppLog } from "@/hooks/useAppLog";
import {
  CreateExternalNotifySystemDto,
  ExternalNotifySystemType,
  GetExternalNotifySystemsDocument,
  useCreateExternalNotifySystemMutation,
} from "@/generated/gql-operations-generated";

interface OnboardingContextType {
  // Server Configuration
  customServerUrl: string;
  useCustomServer: boolean;
  testingServer: boolean;
  testResult: { success: boolean; message: string } | null;
  setCustomServerUrl: (url: string) => void;
  setUseCustomServer: (value: boolean) => void;
  setTestingServer: (value: boolean) => void;
  setTestResult: (result: { success: boolean; message: string } | null) => void;
  testServerConnection: () => Promise<void>;

  // External system (optional, only when backend enables it)
  step1ExternalSystemMode: "none" | "create" | "existing";
  step1SelectedExistingExternalSystemId: string | null;
  step1ExternalSystemType: ExternalNotifySystemType;
  step1ExternalSystemName: string;
  step1ExternalSystemBaseUrl: string;
  step1ExternalSystemAuthUser: string;
  step1ExternalSystemAuthPassword: string;
  step1ExternalSystemAuthToken: string;
  step1CreatedExternalSystemId: string | null;
  setStep1ExternalSystemMode: (value: "none" | "create" | "existing") => void;
  setStep1SelectedExistingExternalSystemId: (id: string | null) => void;
  setStep1ExternalSystemType: (value: ExternalNotifySystemType) => void;
  setStep1ExternalSystemName: (value: string) => void;
  setStep1ExternalSystemBaseUrl: (value: string) => void;
  setStep1ExternalSystemAuthUser: (value: string) => void;
  setStep1ExternalSystemAuthPassword: (value: string) => void;
  setStep1ExternalSystemAuthToken: (value: string) => void;
  createStep1ExternalSystemIfNeeded: () => Promise<void>;

  // Retention and auto-download
  step3RetentionPreset: string;
  setStep3RetentionPreset: (preset: string) => void;
  step3MaxCacheSizeMB: number | undefined;
  setStep3MaxCacheSizeMB: (value: number | undefined) => void;
  step3MaxCacheAgeDays: number | undefined;
  setStep3MaxCacheAgeDays: (value: number | undefined) => void;
  step3MaxNotifications: number | undefined;
  setStep3MaxNotifications: (value: number | undefined) => void;
  step3MaxNotificationsDays: number | undefined;
  setStep3MaxNotificationsDays: (value: number | undefined) => void;
  step3AutoDownloadEnabled: boolean;
  setStep3AutoDownloadEnabled: (enabled: boolean) => void;
  step3WifiOnlyDownload: boolean;
  setStep3WifiOnlyDownload: (wifiOnly: boolean) => void;

  /** Applies the external system, server URL, retention and download options. */
  applyAdvancedOptions: () => Promise<void>;
}

const OnboardingContext = createContext<OnboardingContextType | undefined>(
  undefined
);

export const useOnboarding = () => {
  const context = useContext(OnboardingContext);
  if (!context) {
    throw new Error("useOnboarding must be used within OnboardingProvider");
  }
  return context;
};

interface OnboardingProviderProps {
  children: ReactNode;
}

export const OnboardingProvider: React.FC<OnboardingProviderProps> = ({
  children,
}) => {
  const { logAppEvent } = useAppLog();

  // Server Configuration
  const initiallyCustomServer = useMemo(
    () => settingsService.hasCustomApiUrl(),
    []
  );
  const [customServerUrl, setCustomServerUrl] = useState(() =>
    settingsService.hasCustomApiUrl() ? settingsService.getCustomApiUrl() : ""
  );
  const [useCustomServer, setUseCustomServer] = useState(initiallyCustomServer);
  const [testingServer, setTestingServer] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  const [step1ExternalSystemMode, setStep1ExternalSystemMode] = useState<
    "none" | "create" | "existing"
  >("none");
  const [step1SelectedExistingExternalSystemId, setStep1SelectedExistingExternalSystemId] =
    useState<string | null>(null);
  const [step1ExternalSystemType, setStep1ExternalSystemType] = useState(
    ExternalNotifySystemType.Ntfy
  );
  const [step1ExternalSystemName, setStep1ExternalSystemName] = useState("");
  const [step1ExternalSystemBaseUrl, setStep1ExternalSystemBaseUrl] =
    useState("");
  const [step1ExternalSystemAuthUser, setStep1ExternalSystemAuthUser] =
    useState("");
  const [step1ExternalSystemAuthPassword, setStep1ExternalSystemAuthPassword] =
    useState("");
  const [step1ExternalSystemAuthToken, setStep1ExternalSystemAuthToken] =
    useState("");
  const [step1CreatedExternalSystemId, setStep1CreatedExternalSystemId] =
    useState<string | null>(null);

  // Step 3: Retention and Auto-download - Just local state, no persistence here
  const [step3RetentionPreset, setStep3RetentionPreset] =
    useState<string>("balanced");
  const [step3MaxCacheSizeMB, setStep3MaxCacheSizeMB] = useState<
    number | undefined
  >(500);
  const [step3MaxCacheAgeDays, setStep3MaxCacheAgeDays] = useState<
    number | undefined
  >(30);
  const [step3MaxNotifications, setStep3MaxNotifications] = useState<
    number | undefined
  >(1000);
  const [step3MaxNotificationsDays, setStep3MaxNotificationsDays] = useState<
    number | undefined
  >(90);
  const [step3AutoDownloadEnabled, setStep3AutoDownloadEnabled] =
    useState<boolean>(true); // Default ON
  const [step3WifiOnlyDownload, setStep3WifiOnlyDownload] =
    useState<boolean>(false); // Default OFF

  // Initialize download settings and retention preset with current values from settings service
  useEffect(() => {
    try {
      const currentDownloadSettings = settingsService.getDownloadSettings();
      setStep3AutoDownloadEnabled(currentDownloadSettings.autoDownloadEnabled);
      setStep3WifiOnlyDownload(currentDownloadSettings.wifiOnlyDownload);

      // Initialize retention preset based on current settings
      const currentRetentionPolicies = settingsService.getRetentionPolicies();
      const detectedPreset = detectRetentionPreset(currentRetentionPolicies);
      setStep3RetentionPreset(detectedPreset);

      // If custom preset, set the current values
      if (detectedPreset === "custom") {
        setStep3MaxCacheSizeMB(currentRetentionPolicies.maxCacheSizeMB);
        setStep3MaxCacheAgeDays(currentRetentionPolicies.maxCageAgeDays);
        setStep3MaxNotifications(
          currentRetentionPolicies.maxCachedNotifications
        );
        setStep3MaxNotificationsDays(
          currentRetentionPolicies.maxCachedNotificationsDay
        );
      }
    } catch (error) {
      console.warn(
        "[Onboarding] Could not load current settings, using defaults:",
        error
      );
    }
  }, []);

  const [createExternalNotifySystemMutation] =
    useCreateExternalNotifySystemMutation({
      update: (cache, { data }) => {
        if (data?.createExternalNotifySystem) {
          const existing = cache.readQuery<{
            externalNotifySystems: unknown[];
          }>({ query: GetExternalNotifySystemsDocument });
          if (existing?.externalNotifySystems) {
            cache.writeQuery({
              query: GetExternalNotifySystemsDocument,
              data: {
                externalNotifySystems: [
                  ...existing.externalNotifySystems,
                  data.createExternalNotifySystem,
                ],
              },
            });
          }
        }
      },
    });

  const createStep1ExternalSystemIfNeeded = useCallback(async () => {
    if (step1ExternalSystemMode === "existing" && step1SelectedExistingExternalSystemId) {
      setStep1CreatedExternalSystemId(step1SelectedExistingExternalSystemId);
      return;
    }
    if (step1ExternalSystemMode !== "create") return;
    const name = step1ExternalSystemName.trim();
    const baseUrl = step1ExternalSystemBaseUrl.trim().replace(/\/$/, "");
    if (!name || !baseUrl) {
      throw new Error("External system name and URL are required");
    }
    const input: CreateExternalNotifySystemDto = {
      type: step1ExternalSystemType as ExternalNotifySystemType,
      name,
      baseUrl,
      ...(step1ExternalSystemType === ExternalNotifySystemType.Ntfy && {
        authUser: step1ExternalSystemAuthUser.trim() || undefined,
        authPassword: step1ExternalSystemAuthPassword
          ? step1ExternalSystemAuthPassword
          : undefined,
      }),
      ...(step1ExternalSystemType === ExternalNotifySystemType.Gotify && {
        authToken: step1ExternalSystemAuthToken.trim() || undefined,
      }),
    };
    const result = await createExternalNotifySystemMutation({
      variables: { input },
    });
    const created = result.data?.createExternalNotifySystem;
    if (created?.id) {
      setStep1CreatedExternalSystemId(created.id);
    }
  }, [
    step1ExternalSystemMode,
    step1SelectedExistingExternalSystemId,
    step1ExternalSystemName,
    step1ExternalSystemBaseUrl,
    step1ExternalSystemType,
    step1ExternalSystemAuthUser,
    step1ExternalSystemAuthPassword,
    step1ExternalSystemAuthToken,
    createExternalNotifySystemMutation,
  ]);

  const testServerConnection = useCallback(async () => {
    if (!customServerUrl) {
      setTestResult({
        success: false,
        message: "Please enter a server URL",
      });
      return;
    }

    setTestingServer(true);
    setTestResult(null);
    try {
      // Clean the URL (remove trailing slashes and /api/v1 if present)
      let cleanUrl = customServerUrl.trim().replace(/\/+$/, '');
      cleanUrl = cleanUrl.replace(/\/api\/v1\/?$/, '');
      
      const healthUrl = `${cleanUrl}/${API_PREFIX}/health`;
      
      const response = await fetch(healthUrl, {
        method: "GET",
      });

      if (response.ok) {
        setTestResult({
          success: true,
          message: "Connection successful",
        });
      } else {
        setTestResult({
          success: false,
          message: "Server not responding",
        });
      }
    } catch (error) {
      setTestResult({
        success: false,
        message: "Connection failed",
      });
      logAppEvent({
        event: "onboarding_test_connection_error",
        level: "error",
        message: "Failed to test server connection",
        context: "OnboardingContext.testServerConnection",
        error,
        data: { url: customServerUrl },
      }).catch(() => {});
    } finally {
      setTestingServer(false);
    }
  }, [customServerUrl, logAppEvent]);

  const applyAdvancedOptions = useCallback(async () => {
    try {
      await createStep1ExternalSystemIfNeeded();

      // Touch the endpoint only when the user actually changed it.
      if (useCustomServer && customServerUrl.trim()) {
        await settingsService.saveApiEndpoint(customServerUrl.trim());
      } else if (!useCustomServer && initiallyCustomServer) {
        await settingsService.clearApiEndpoint();
      }

      await settingsService.updateRetentionPolicies({
        maxCacheSizeMB: step3MaxCacheSizeMB,
        maxCageAgeDays: step3MaxCacheAgeDays,
        maxCachedNotifications: step3MaxNotifications,
        maxCachedNotificationsDay: step3MaxNotificationsDays,
      });
      await settingsService.updateDownloadSettings({
        autoDownloadEnabled: step3AutoDownloadEnabled,
        wifiOnlyDownload: step3WifiOnlyDownload,
      });
    } catch (error) {
      console.error("[Onboarding] Error applying advanced options:", error);
      logAppEvent({
        event: "onboarding_apply_settings_error",
        level: "error",
        message: "Error applying onboarding advanced options",
        context: "OnboardingContext.applyAdvancedOptions",
        error,
      }).catch(() => {});
      throw error;
    }
  }, [
    createStep1ExternalSystemIfNeeded,
    useCustomServer,
    customServerUrl,
    initiallyCustomServer,
    step3MaxCacheSizeMB,
    step3MaxCacheAgeDays,
    step3MaxNotifications,
    step3MaxNotificationsDays,
    step3AutoDownloadEnabled,
    step3WifiOnlyDownload,
    logAppEvent,
  ]);

  const value = useMemo<OnboardingContextType>(() => ({
    customServerUrl,
    useCustomServer,
    testingServer,
    testResult,
    setCustomServerUrl,
    setUseCustomServer,
    setTestingServer,
    setTestResult,
    testServerConnection,
    step1ExternalSystemMode,
    step1SelectedExistingExternalSystemId,
    step1ExternalSystemType,
    step1ExternalSystemName,
    step1ExternalSystemBaseUrl,
    step1ExternalSystemAuthUser,
    step1ExternalSystemAuthPassword,
    step1ExternalSystemAuthToken,
    step1CreatedExternalSystemId,
    setStep1ExternalSystemMode,
    setStep1SelectedExistingExternalSystemId,
    setStep1ExternalSystemType,
    setStep1ExternalSystemName,
    setStep1ExternalSystemBaseUrl,
    setStep1ExternalSystemAuthUser,
    setStep1ExternalSystemAuthPassword,
    setStep1ExternalSystemAuthToken,
    createStep1ExternalSystemIfNeeded,
    step3RetentionPreset,
    setStep3RetentionPreset,
    step3MaxCacheSizeMB,
    setStep3MaxCacheSizeMB,
    step3MaxCacheAgeDays,
    setStep3MaxCacheAgeDays,
    step3MaxNotifications,
    setStep3MaxNotifications,
    step3MaxNotificationsDays,
    setStep3MaxNotificationsDays,
    step3AutoDownloadEnabled,
    setStep3AutoDownloadEnabled,
    step3WifiOnlyDownload,
    setStep3WifiOnlyDownload,
    applyAdvancedOptions,
  }), [
    customServerUrl, useCustomServer, testingServer, testResult,
    testServerConnection, createStep1ExternalSystemIfNeeded,
    step1ExternalSystemMode, step1SelectedExistingExternalSystemId,
    step1ExternalSystemType, step1ExternalSystemName,
    step1ExternalSystemBaseUrl, step1ExternalSystemAuthUser,
    step1ExternalSystemAuthPassword, step1ExternalSystemAuthToken,
    step1CreatedExternalSystemId,
    step3RetentionPreset, step3MaxCacheSizeMB, step3MaxCacheAgeDays,
    step3MaxNotifications, step3MaxNotificationsDays,
    step3AutoDownloadEnabled, step3WifiOnlyDownload,
    applyAdvancedOptions,
  ]);

  return (
    <OnboardingContext.Provider value={value}>
      {children}
    </OnboardingContext.Provider>
  );
};
