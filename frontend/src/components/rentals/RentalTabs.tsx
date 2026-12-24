import React from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { colors } from "@/src/theme";
import { SectionTabs } from "@/src/components/layout/SectionTabs";

export const RENTAL_TAB_ROUTES = {
  active: "/(app)/operations/rentals",
  outbound: "/(app)/operations/outbound",
  inbound: "/(app)/operations/inbound",
  forecast: "/(app)/operations/capacity",
  history: "/(app)/operations/history",
};

export type RentalTabKey = keyof typeof RENTAL_TAB_ROUTES;

export const RentalTabs: React.FC<{ active: RentalTabKey; counts?: Partial<Record<RentalTabKey, number>> }> = ({ active, counts }) => {
  const router = useRouter();
  return (
    <View>
      <SectionTabs testID="rental-tabs" active={active} tabs={[
        { key: "active", label: "Active", route: RENTAL_TAB_ROUTES.active },
        { key: "outbound", label: "Outbound", route: RENTAL_TAB_ROUTES.outbound },
        { key: "inbound", label: "Inbound", route: RENTAL_TAB_ROUTES.inbound },
        { key: "forecast", label: "Forecast", route: RENTAL_TAB_ROUTES.forecast },
      ]} />
      {active === "active" || active === "history" ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 }}>
          <Text style={{ color: colors.inkSecondary }}>{counts?.[active]} {active === "active" ? "active rentals" : "completed rentals"}</Text>
          <TouchableOpacity accessibilityRole="button" style={{ paddingVertical: 12 }}
            onPress={() => router.replace(RENTAL_TAB_ROUTES[active === "active" ? "history" : "active"] as any)}>
            <Text style={{ color: colors.primary, fontWeight: "600" }}>{active === "active" ? "History" : "Back to active"}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
};
