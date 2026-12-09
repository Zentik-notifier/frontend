import { NotificationsListWithContext } from "@/components/NotificationsList";
import PushSetupBanners from "@/components/PushSetup/PushSetupBanners";
import React from "react";
import { View } from "react-native";

export default function NotificationsPage() {
  return (
    <View style={{ flex: 1 }}>
      <PushSetupBanners />
      <NotificationsListWithContext />
    </View>
  );
}
