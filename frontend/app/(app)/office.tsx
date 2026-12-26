// Yard office display: a wall/desk monitor view with no app chrome
// (AppShell hides the sidebar/top bar/bottom nav on /office). Shows every
// open job site on the map, live fleet counts, and open dispatches, and
// refreshes itself every minute. The map only re-fits when the set of sites
// changes, so an unchanged refresh doesn't yank the view around.
import React, { useCallback, useMemo, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { MapCanvas, type Pin } from "@/src/components/MapCanvas";
import { api } from "@/src/api/client";
import { shopPin, type SiteWithShop } from "@/src/config/shop-location";
import { isDispatchLive } from "@/src/domain/status";
import type { LedgerEquipment } from "@/src/hooks/use-equipment-ledger";
import { sumRollups } from "@/src/utils/inventory-rollup";
import { buildJobSites, sitePins, useLocatedSites, SITE_TAB_LABEL, type SiteDispatch, type SiteRental } from "@/src/domain/job-sites";

const REFRESH_MS = 60_000;
const TAB_ORDER = { on_rent: 0, pickups: 1, going_out: 2 } as const;
type Snapshot = { rentals: SiteRental[]; dispatches: SiteDispatch[]; site: SiteWithShop; equipment: LedgerEquipment[]; at: Date };
const time = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export default function Office() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const narrow = width < 760;
  const [data, setData] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [selected, select] = useState<string>();
  const [missingOnly, filter] = useState(false);
  const [fitKey, fitAll] = useState(0);
  const [retry, restart] = useState(0);

  useFocusEffect(useCallback(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const [rentals, dispatches, site, equipment] = await Promise.all([
          api<SiteRental[]>("/rentals"), api<SiteDispatch[]>("/dispatches"),
          api<SiteWithShop>("/site"), api<LedgerEquipment[]>("/equipment"),
        ]);
        if (stopped) return;
        // Keep the previous object identity when nothing changed so the
        // site list, pins and map viewport stay put on a quiet refresh.
        setData((prev) => ({
          rentals: prev && same(prev.rentals, rentals) ? prev.rentals : rentals,
          dispatches: prev && same(prev.dispatches, dispatches) ? prev.dispatches : dispatches,
          site: prev && same(prev.site, site) ? prev.site : site,
          equipment, at: new Date(),
        }));
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        if (!stopped) timer = setTimeout(refresh, REFRESH_MS);
      }
    }
    refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [retry]));

  const baseSites = useMemo(() => buildJobSites(data?.rentals ?? [], data?.dispatches ?? [])
    .sort((a, b) => TAB_ORDER[a.tab] - TAB_ORDER[b.tab] || a.title.localeCompare(b.title)), [data?.rentals, data?.dispatches]);
  const sites = useLocatedSites(baseSites);
  const badges = useMemo(() => new Map(sites.map((s, i) => [s.id, String(i + 1)])), [sites]);
  const pins: Pin[] = useMemo(() => [{ ...shopPin(data?.site), badge: "Y" }, ...sitePins(sites, badges)] as Pin[], [sites, badges, data?.site]);
  const moves = useMemo(() => (data?.dispatches ?? []).filter((m) => isDispatchLive(m.status))
    .sort((a, b) => (a.scheduled_date || "z").localeCompare(b.scheduled_date || "z")), [data?.dispatches]);
  const stock = useMemo(() => sumRollups(data?.equipment ?? []), [data?.equipment]);

  const job = sites.find((r) => r.id === selected);
  const focus = pins.find((p) => p.id === selected);
  const unpinned = sites.filter((s) => s.lat == null).length;
  const approx = sites.filter((s) => s.approx).length;
  const go = (path: string) => router.push(("/(app)/" + path) as any);
  const openSite = (id: string) => {
    const s = sites.find((x) => x.id === id);
    if (s) go((s.kind === "dispatch" ? "operations/dispatch?open=" : "operations/rentals?open=") + encodeURIComponent(s.id));
  };
  const reset = () => { select(undefined); filter(false); };
  const sidePanelWidth = Math.min(450, Math.max(310, width * 0.27));

  const body = <>
    <View style={[s.bar, narrow && { gap: 12, flexWrap: "wrap" }]}>
      <Text style={[s.title, narrow && { fontSize: 20 }]}>Yard operations</Text>
      <TouchableOpacity onPress={() => restart((v) => v + 1)} testID="office-refresh">
        <Text style={[s.light, failed && { color: "#ffbd78" }]}>{failed ? "Refresh failed · Retry" : "Refresh ↻"}{data ? " · " + time(data.at) + " CT" : ""}</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => router.replace("/(app)" as any)} testID="office-exit"><Text style={s.light}>Exit display ×</Text></TouchableOpacity>
    </View>
    {!data ? <Text style={s.light}>{failed ? "Data unavailable. Retrying in one minute." : "Loading fleet…"}</Text> : <>
      {failed && <Text style={{ color: "#ffbd78", paddingBottom: 8 }}>Showing last successful update. Counts and locations may be stale.</Text>}
      <View style={[s.metrics, narrow && { flexWrap: "wrap", gap: 6, marginBottom: 10 }]} testID="office-metrics">
        {([
          ["At yard", stock.atYard, "inventory"], ["Out on rent", stock.out, "operations/rentals"],
          ["Repairs", stock.repair, "inventory?view=repairs"], ["Outbound", moves.filter((m) => m.direction === "outbound").length, "operations/outbound"],
          ["Inbound", moves.filter((m) => m.direction === "inbound").length, "operations/inbound"],
        ] as const).map(([label, value, path]) => <TouchableOpacity key={label} style={[s.metric, narrow && s.metricNarrow]} onPress={() => go(path)} testID={`office-metric-${label.toLowerCase().replace(/ /g, "-")}`}>
          <Text style={[s.light, narrow && { fontSize: 13 }]}>{label}</Text><Text style={[s.number, narrow && { fontSize: 22 }]}>{value.toLocaleString()}</Text>
        </TouchableOpacity>)}
      </View>
      <View style={{ ...(narrow ? s.fixed : { flex: 1 }), flexDirection: narrow ? "column" : "row", gap: narrow ? 10 : 14 }}>
        <View style={[s.panel, narrow && { ...s.fixed, height: 360 }]} testID="office-map-panel">
          <View style={s.row}>
            <Text style={s.bold} testID="office-map-count">Job sites · {pins.length - 1} of {sites.length} on map</Text>
            <TouchableOpacity onPress={() => { reset(); fitAll((v) => v + 1); }} testID="office-fit-all"><Text style={s.link}>Fit all</Text></TouchableOpacity>
          </View>
          <MapCanvas key={fitKey} pins={pins} selectedId={focus?.id} center={focus}
            onPinPress={(p) => { if (p.status === "shop") go("inventory"); else { filter(false); select(p.id); } }} />
          <View style={s.row}>
            <Text style={[s.link, { flex: 1 }]} numberOfLines={1}>Y · {pins[0].subtitle}</Text>
            <Text style={s.muted}>{approx ? `${approx} at town centre (approx.)` : "Recorded locations"}</Text>
          </View>
        </View>
        <View style={[s.panel, !narrow && { flex: 0, flexBasis: sidePanelWidth, width: sidePanelWidth }, narrow && s.fixed]}>
          <View style={s.row}>
            <Text style={s.bold} testID="office-site-count">Open sites · {sites.length}</Text>
            <TouchableOpacity onPress={() => { select(undefined); filter(!missingOnly); }} testID="office-unpinned-toggle">
              <Text style={[s.link, unpinned > 0 && { color: "#a04810" }]}>{missingOnly ? "Show all" : `${unpinned} unpinned`}</Text>
            </TouchableOpacity>
          </View>
          {job && <View style={{ backgroundColor: "#dcf6ef", padding: 14 }} testID="office-site-detail">
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={[s.bold, { flex: 1 }]}>{job.title}</Text>
              <TouchableOpacity onPress={reset}><Text style={s.link}>Close</Text></TouchableOpacity>
            </View>
            <Text style={s.muted}>{job.customer} · {SITE_TAB_LABEL[job.tab]}{job.date ? " · " + job.date.slice(5, 10) : ""}{job.approx ? " · pin at town centre" : ""}</Text>
            <ScrollView style={{ maxHeight: 120 }}>
              {job.items.length ? job.items.map((line, i) => <Text key={i} style={s.muted}>{line}</Text>)
                : <Text style={s.muted}>No equipment list recorded</Text>}
            </ScrollView>
            <TouchableOpacity onPress={() => openSite(job.id)}><Text style={s.link}>Open {job.kind === "dispatch" ? "job" : "rental"} →</Text></TouchableOpacity>
          </View>}
          <ScrollView style={narrow ? { maxHeight: 360 } : { flex: 2, flexBasis: 0 }} testID="office-site-list">
            {sites.map((r) => missingOnly && r.lat != null ? null :
              <TouchableOpacity key={r.id} style={[s.row, selected === r.id && { backgroundColor: "#edf9f7" }]} onPress={() => select(r.id)}>
                <Text style={[s.badge, r.lat == null && { backgroundColor: "#a04810" }]}>{r.lat != null ? badges.get(r.id) : "?"}</Text>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.bold}>{r.title}</Text>
                  <Text numberOfLines={1} style={s.muted}>{r.customer !== r.title ? r.customer + " · " : ""}{SITE_TAB_LABEL[r.tab]}{r.late ? " · late" : ""}</Text>
                </View>
              </TouchableOpacity>)}
            {(!sites.length || (missingOnly && !unpinned)) && <Text style={s.rowText}>{missingOnly ? "Every site is on the map" : "No open job sites"}</Text>}
          </ScrollView>
          <Text style={[s.bold, { padding: 14, backgroundColor: "#e7eef3" }]}>Open dispatches · {moves.length}</Text>
          <ScrollView style={narrow ? { maxHeight: 300 } : { flex: 1, flexBasis: 0 }}>
            {!moves.length && <Text style={s.rowText}>No open dispatches</Text>}
            {moves.map((m) => <TouchableOpacity style={s.row} key={m.id} onPress={() => go("operations/dispatch?open=" + encodeURIComponent(m.id))}>
              <Text style={s.link}>{m.direction === "inbound" ? "IN" : "OUT"}</Text>
              <Text style={[s.bold, { flex: 1 }]} numberOfLines={1}>{m.job_site || m.customer_name}</Text>
              <Text style={s.muted}>{m.scheduled_date?.slice(5, 10) || "TBD"}</Text>
            </TouchableOpacity>)}
          </ScrollView>
        </View>
      </View>
    </>}
  </>;
  // Phones stack map + lists, so the display scrolls; monitors fit one screen.
  return narrow
    ? <ScrollView style={s.root} contentContainerStyle={{ padding: 10, paddingBottom: 24 }} testID="office-display">{body}</ScrollView>
    : <View style={[s.root, { padding: 16 }]} testID="office-display">{body}</View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0b2134" },
  bar: { flexDirection: "row", alignItems: "center", gap: 24, paddingBottom: 14 },
  title: { flex: 1, fontSize: 26, fontWeight: "800", color: "white" },
  light: { fontSize: 16, fontWeight: "600", color: "#d4e6ef" },
  metrics: { flexDirection: "row", gap: 10, marginBottom: 14 },
  metric: { flex: 1, backgroundColor: "#17354e", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  metricNarrow: { flexBasis: "30%", flexGrow: 1, paddingHorizontal: 10, paddingVertical: 6 },
  number: { fontSize: 30, color: "#80eed0", fontWeight: "700" },
  // RN-web compiles flex:0 to a 0% basis, which would collapse fixed heights.
  fixed: { flexGrow: 0, flexShrink: 0, flexBasis: "auto" },
  panel: { flex: 1, minWidth: 0, backgroundColor: "white", borderRadius: 12, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, padding: 14, borderBottomWidth: 1, borderBottomColor: "#e4ebef" },
  bold: { fontSize: 17, fontWeight: "700", color: "#102b40" },
  muted: { fontSize: 15, color: "#50667a", lineHeight: 23 },
  rowText: { padding: 14, fontSize: 16, color: "#50667a" },
  link: { fontSize: 16, fontWeight: "700", color: "#007361", paddingVertical: 4 },
  badge: { width: 34, lineHeight: 34, borderRadius: 17, overflow: "hidden", backgroundColor: "#153d66", fontWeight: "700", color: "white", textAlign: "center" },
});
