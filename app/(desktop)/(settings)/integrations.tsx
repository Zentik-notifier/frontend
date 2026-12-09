import IntegrationRecipes from "@/components/Integrations/IntegrationRecipes";
import PaperScrollView from "@/components/ui/PaperScrollView";
import React from "react";

export default function IntegrationsScreen() {
  return (
    <PaperScrollView>
      <IntegrationRecipes />
    </PaperScrollView>
  );
}
