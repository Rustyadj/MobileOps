import React, { useCallback, useMemo, useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { MapCanvas, type Pin } from "@/src/components/MapCanvas";
import { api } from "@/src/api/client";
import { shopPin, type SiteWithShop } from "@/src/config/shop-location";
import { isRentalReturned, isDispatchLive } from "@/src/domain/status";
import type { NextMovement } from "@/src/components/dashboard/WhatsNext";
import type { LedgerEquipment } from "@/src/hooks/use-equipment-ledger";
import { sumRollups } from "@/src/utils/inventory-rollup";

type Rental = { id: string; customer_name: string; job_site: string; status: string; lat?: number | null; lng?: number | null;
  lines: { name: string; qty: number; delivered_qty?: number; returned_qty: number }[] };
type Snapshot = { rentals: Rental[]; site: SiteWithShop; equipment: LedgerEquipment[]; moves: NextMovement[]; at: Date };
const located = (r: Rental) => r.lat != null && r.lng != null && Number.isFinite(r.lat) && Number.isFinite(r.lng)
  && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180 && !!(r.lat || r.lng);
const time = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });

export default function Office() {
  const router = useRouter();
  const { width } = useWindowDimensions();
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
        const [rentals, site, equipment, moves] = await Promise.all([
          api<Rental[]>("/rentals"), api<SiteWithShop>("/site"),
          api<LedgerEquipment[]>("/equipment"), api<NextMovement[]>("/dispatches"),
        ]);
        if (!stopped) {
          setData(previous => {
            const next = { rentals, site, equipment, moves, at: new Date() };
            if (previous && JSON.stringify([previous.rentals, previous.site]) === JSON.stringify([rentals, site])) {
              next.rentals = previous.rentals;
              next.site = previous.site;
            }
            return next;
          });
          setFailed(false);
        }
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        if (!stopped) timer = setTimeout(refresh, 60000);
      }
    }
    refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [retry]));

  const { jobs, pins } = useMemo(() => {
    const jobs = (data?.rentals ?? []).filter(r => !isRentalReturned(r.status))
      .sort((a,b) => (a.job_site || a.customer_name).localeCompare(b.job_site || b.customer_name));
    const pins: (Pin & { badge: string })[] = [{ ...shopPin(data?.site), badge: "Y" }];
    jobs.forEach((r,i) => {
      if (located(r)) pins.push({ id: r.id, lat: r.lat!, lng: r.lng!, status: r.status,
        title: r.job_site || r.customer_name, subtitle: r.customer_name, badge: String(i+1) });
    });
    return { jobs, pins };
  }, [data?.rentals, data?.site]);
  const { stock, moves } = useMemo(() => {
    const moves = (data?.moves ?? []).filter(m => isDispatchLive(m.status))
      .sort((a,b) => (a.scheduled_date || "z").localeCompare(b.scheduled_date || "z"));
    return { stock: sumRollups(data?.equipment ?? []), moves };
  }, [data]);
  const job = jobs.find(r => r.id === selected);
  const focus = pins.find(p => p.id === selected);
  const missing = jobs.length + 1 - pins.length;
  const go = (path: string) => router.push(("/(app)/" + path) as any);
  const home = () => router.replace("/(app)" as any);
  const reset = () => { select(undefined); filter(false); };
  return <View style={s.root}>
    <View style={s.bar}>
      <Text style={s.title}>Yard operations</Text>
      <TouchableOpacity onPress={() => restart(v => v+1)}>
        <Text style={[s.light, failed && { color: "#ffbd78" }]}>{failed ? "Refresh failed · Retry" : "Refresh ↻"}  {data ? " · " + time(data.at) + " CT" : ""}</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={home}><Text style={s.light}>Exit display ×</Text></TouchableOpacity>
    </View>
    {!data ? <Text style={s.light}>{failed ? "Data unavailable. Retrying in one minute." : "Loading fleet…"}</Text> : <>
      {failed && <Text style={{color:"#ffbd78", paddingBottom:8}}>Showing last successful update. Counts and locations may be stale.</Text>}
      <View style={s.metrics}>
        {([
          ["At yard", stock.atYard, "inventory"], ["Out on rent", stock.out, "operations/rentals"],
          ["Repairs", stock.repair, "inventory?view=repairs"], ["Outbound", moves.filter(m=>m.direction==="outbound").length, "operations/outbound"],
          ["Inbound", moves.filter(m=>m.direction==="inbound").length, "operations/inbound"],
        ] as const).map(([label,value,path]) => <TouchableOpacity key={label} style={s.metric} onPress={()=>go(path)}>
          <Text style={s.light}>{label}</Text><Text style={s.number}>{value.toLocaleString()}</Text>
        </TouchableOpacity>)}
      </View>
      <View style={{ flex:1, flexDirection:width < 760 ? "column" : "row", gap:14 }}>
        <View style={s.panel}>
          <View style={s.row}>
            <Text style={s.bold}>Rental map · {pins.length-1} of {jobs.length} mapped</Text>
            <TouchableOpacity onPress={()=>{reset(); fitAll(v=>v+1);}}><Text style={s.link}>Fit all</Text></TouchableOpacity>
          </View>
          <MapCanvas key={fitKey} pins={pins} selectedId={focus?.id} center={focus}
            onPinPress={p=>{ if(p.status==="shop") go("inventory"); else {filter(false); select(p.id);} }} />
          <View style={s.row}>
            <Text style={s.link} numberOfLines={1}>Y  ·  {pins[0].subtitle}</Text>
            <Text style={s.muted}>Recorded locations</Text>
          </View>
        </View>
        <View style={[s.panel,width>=760 && {flex:0,flexBasis:Math.min(450,Math.max(310,width*.27)),width:Math.min(450,Math.max(310,width*.27))}]}>
          <View style={s.row}>
            <Text style={s.bold}>Active · {jobs.length}</Text>
            <TouchableOpacity onPress={()=>{select(undefined);filter(!missingOnly);}}>
              <Text style={[s.link,missing>0 && {color:"#a04810"}]}>{missingOnly ? "Show all" : missing+" unpinned"}</Text>
            </TouchableOpacity>
          </View>
          {job && <View style={{backgroundColor:"#dcf6ef",padding:14}}>
            <View style={{flexDirection:"row",justifyContent:"space-between"}}>
              <Text style={[s.bold,{flex:1}]}>{job.job_site || job.customer_name}</Text>
              <TouchableOpacity onPress={reset}><Text style={s.link}>Close</Text></TouchableOpacity>
            </View>
            <ScrollView style={{maxHeight:120}}>
              {job.lines.map((line,i)=><Text key={i} style={s.muted}>{Math.max(0,(line.delivered_qty ?? line.qty)-(line.returned_qty || 0))} × {line.name}</Text>)}
            </ScrollView>
            <TouchableOpacity onPress={()=>go("operations/rentals?open="+encodeURIComponent(job.id))}><Text style={s.link}>Open rental →</Text></TouchableOpacity>
          </View>}
          <ScrollView style={{flex:2,flexBasis:0}}>
            {jobs.map((r,i)=>missingOnly && located(r) ? null :
              <TouchableOpacity key={r.id} style={[s.row,selected===r.id && {backgroundColor:"#edf9f7"}]} onPress={()=>select(r.id)}>
                <Text style={[s.badge,!located(r)&&{backgroundColor:"#a04810"}]}>{located(r)?i+1:"?"}</Text>
                <View style={{flex:1}}>
                  <Text numberOfLines={1} style={s.bold}>{r.job_site || r.customer_name}</Text>
                  <Text numberOfLines={1} style={s.muted}>{r.customer_name}</Text>
                </View>
              </TouchableOpacity>)}
            {(!jobs.length || (missingOnly && !missing)) && <Text style={s.rowText}>{missingOnly?"All rentals mapped":"No active rentals"}</Text>}
          </ScrollView>
          <Text style={[s.bold,{padding:14,backgroundColor:"#e7eef3"}]}>Open dispatches · {moves.length}</Text>
          <ScrollView style={{flex:1,flexBasis:0}}>
            {!moves.length && <Text style={s.rowText}>No open dispatches</Text>}
            {moves.map(m=><TouchableOpacity style={s.row} key={m.id} onPress={()=>go("operations/dispatch?open="+encodeURIComponent(m.id))}>
              <Text style={s.link}>{m.direction==="inbound"?"IN":"OUT"}</Text>
              <Text style={[s.bold,{flex:1}]} numberOfLines={1}>{m.job_site || m.customer_name}</Text>
              <Text style={s.muted}>{m.scheduled_date?.slice(5,10) || "TBD"}</Text>
            </TouchableOpacity>)}
          </ScrollView>
        </View>
      </View>
    </>}
  </View>;
}

const s=StyleSheet.create({
  root:{flex:1,backgroundColor:"#0b2134",padding:16},
  bar:{flexDirection:"row",alignItems:"center",gap:24,paddingBottom:14},
  title:{flex:1,fontSize:26,fontWeight:"800",color:"white"},
  light:{fontSize:16,fontWeight:"600",color:"#d4e6ef"},
  metrics:{flexDirection:"row",gap:10,marginBottom:14},
  metric:{flex:1,backgroundColor:"#17354e",borderRadius:10,paddingHorizontal:16,paddingVertical:10},
  number:{fontSize:30,color:"#80eed0",fontWeight:"700"},
  panel:{flex:1,minWidth:0,backgroundColor:"white",borderRadius:12,overflow:"hidden"},
  row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10,padding:14,borderBottomWidth:1,borderBottomColor:"#e4ebef"},
  bold:{fontSize:17,fontWeight:"700",color:"#102b40"},
  muted:{fontSize:15,color:"#50667a",lineHeight:23},
  rowText:{padding:14,fontSize:16,color:"#50667a"},
  link:{fontSize:16,fontWeight:"700",color:"#007361",paddingVertical:4},
  badge:{width:34,lineHeight:34,borderRadius:17,overflow:"hidden",backgroundColor:"#153d66",fontWeight:"700",color:"white",textAlign:"center"},
});
