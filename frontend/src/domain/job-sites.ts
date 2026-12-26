// Every open job site the yard cares about, in one list, for the dashboard
// map and the /office display. Sources are the same ones the Rentals board
// uses (inventory rentals + live dispatches, de-duplicated by
// buildRentalsBoard), so the counts on the map match the board.
//
// Most production jobs are planning dispatches with only a town name in
// job_site and no coordinates. A recorded lat/lng always wins. Otherwise
// the town is looked up once through the existing /geocode proxy and the
// pin is flagged `approx`, so nobody reads it as a street address. Names
// that don't resolve to a Texas place near the yard stay unpinned. We never
// guess beyond that.
import { useEffect, useMemo, useState } from "react";
import { geocodeAddress } from "@/src/components/MapCanvas";
import { buildRentalsBoard, type BoardTab } from "@/src/components/dashboard/RentalsBoard";
import { DEFAULT_SHOP } from "@/src/config/shop-location";

type Located = { id: string; lat?: number | null; lng?: number | null };
export type SiteRental = Located & { customer_name: string; job_site: string; start_date: string; due_date?: string | null; status: string; customer_type?: string; job_address?: string; lines?: { name: string; qty: number; delivered_qty?: number; returned_qty?: number }[] };
export type SiteDispatch = Located & { direction: "outbound" | "inbound"; status: string; scheduled_date?: string | null; customer_name: string; job_site: string; driver_name: string; job_address?: string; planning_only?: boolean; requirements?: string[]; lines?: { name: string; qty: number }[] };

export type JobSite = {
  id: string;
  kind: "rental" | "dispatch";
  tab: Exclude<BoardTab, "verify">;
  title: string;
  customer: string;
  status: string;
  date?: string | null;
  late: boolean;
  lat?: number;
  lng?: number;
  /** true = town-centre lookup, not a recorded job-site location */
  approx?: boolean;
  items: string[];
};

export const SITE_TAB_LABEL: Record<JobSite["tab"], string> = { on_rent: "On rent", pickups: "Pickup", going_out: "Going out" };

export const validCoords = (lat?: number | null, lng?: number | null): lat is number =>
  lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) &&
  Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** Open sites only: equipment is on site or about to be. "Check in" rows are back at the yard. */
export function buildJobSites(rentals: SiteRental[], dispatches: SiteDispatch[]): JobSite[] {
  const board = buildRentalsBoard(rentals as any, dispatches as any);
  const rentalById = new Map(rentals.map((r) => [r.id, r]));
  const dispatchById = new Map(dispatches.map((d) => [d.id, d]));
  const sites: JobSite[] = [];
  for (const tab of ["on_rent", "pickups", "going_out"] as const) {
    for (const row of board[tab]) {
      const src: SiteRental | SiteDispatch | undefined = row.kind === "rental" ? rentalById.get(row.id) : dispatchById.get(row.id);
      const items = row.kind === "rental"
        ? ((src as SiteRental)?.lines ?? []).map((l) => `${Math.max(0, (l.delivered_qty ?? l.qty) - (l.returned_qty || 0))} × ${l.name}`)
        : (src as SiteDispatch)?.lines?.length
          ? (src as SiteDispatch).lines!.map((l) => `${l.qty} × ${l.name}`)
          : ((src as SiteDispatch)?.requirements ?? []);
      sites.push({
        id: row.id, kind: row.kind, tab, status: row.status, date: row.date, late: row.late,
        title: row.site && row.site !== "—" ? row.site : row.customer,
        customer: row.customer,
        items,
        ...(validCoords(src?.lat, src?.lng) ? { lat: src!.lat!, lng: src!.lng! } : {}),
      });
    }
  }
  return sites;
}

// ---- Town-centre lookup ---------------------------------------------------
const MAX_KM_FROM_YARD = 450;
const cache = new Map<string, { lat: number; lng: number } | null>();
const STORE_KEY = "icfops.town-geocode.v1";
try {
  const stored = (globalThis as any).localStorage?.getItem(STORE_KEY);
  if (stored) for (const [k, v] of Object.entries(JSON.parse(stored))) cache.set(k, v as any);
} catch { /* native / private mode: memory cache only */ }
const persist = () => {
  try { (globalThis as any).localStorage?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(cache))); } catch { /* ignore */ }
};

/** "Nevada · Unit J1" -> "nevada", "Grandview, TX" -> "grandview". Null when it isn't a place name. */
export function townQuery(site: string): string | null {
  const town = site.split("·")[0].replace(/,\s*(tx|texas)\.?$/i, "").trim();
  if (!town || /\d/.test(town) || /^(test|location pending|tbd|unknown|—)$/i.test(town)) return null;
  return town.toLowerCase();
}

function kmFromYard(lat: number, lng: number) {
  const r = Math.PI / 180;
  const dLat = (lat - DEFAULT_SHOP.lat) * r, dLng = (lng - DEFAULT_SHOP.lng) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(DEFAULT_SHOP.lat * r) * Math.cos(lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

let queue: Promise<void> = Promise.resolve();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Serialised (Nominatim allows ~1 req/s) and cached across refreshes. */
function lookupTown(town: string): Promise<{ lat: number; lng: number } | null> {
  if (cache.has(town)) return Promise.resolve(cache.get(town)!);
  const job = queue.then(async () => {
    if (cache.has(town)) return cache.get(town)!;
    const results = await geocodeAddress(`${town}, Texas`);
    await sleep(1100);
    const hit = results.find((g) => /texas/i.test(g.display_name) && validCoords(g.lat, g.lng) && kmFromYard(g.lat, g.lng) <= MAX_KM_FROM_YARD);
    const value = hit ? { lat: hit.lat, lng: hit.lng } : null;
    // An empty response can be a transient proxy failure; only cache real answers.
    if (results.length || value) { cache.set(town, value); persist(); }
    return value;
  });
  queue = job.then(() => undefined, () => undefined);
  return job;
}

/** Adds approximate town-centre coordinates to sites that have none. */
export function useLocatedSites(sites: JobSite[]): JobSite[] {
  const [, bump] = useState(0);
  const towns = useMemo(
    () => Array.from(new Set(sites.filter((s) => s.lat == null).map((s) => townQuery(s.title)).filter(Boolean))) as string[],
    [sites],
  );
  useEffect(() => {
    let live = true;
    towns.filter((t) => !cache.has(t)).forEach((t) => lookupTown(t).then(() => { if (live) bump((v) => v + 1); }));
    return () => { live = false; };
  }, [towns]);
  const resolved = towns.map((t) => cache.get(t));
  return useMemo(() => sites.map((s) => {
    if (s.lat != null) return s;
    const t = townQuery(s.title);
    const hit = t ? cache.get(t) : null;
    return hit ? { ...s, lat: hit.lat, lng: hit.lng, approx: true } : s;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [sites, JSON.stringify(resolved)]);
}

export type SitePin = { id: string; lat: number; lng: number; title: string; subtitle?: string; status?: string; badge?: string };

/**
 * Map pins for located sites. Several jobs in one town share a town-centre
 * point, so approximate pins at the same spot fan out on a ~1 km ring
 * instead of stacking invisibly on top of each other.
 */
export function sitePins(sites: JobSite[], badges?: Map<string, string>): SitePin[] {
  const groups = new Map<string, JobSite[]>();
  for (const s of sites) {
    if (s.lat == null || s.lng == null) continue;
    const key = `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const pins: SitePin[] = [];
  for (const group of groups.values()) {
    group.forEach((s, i) => {
      const angle = (2 * Math.PI * i) / group.length;
      const r = group.length > 1 ? 0.012 : 0;
      pins.push({
        id: s.id, title: s.title, status: s.status, badge: badges?.get(s.id),
        lat: s.lat! + r * Math.sin(angle), lng: s.lng! + (r * Math.cos(angle)) / Math.cos((s.lat! * Math.PI) / 180),
        subtitle: `${s.customer !== s.title ? s.customer + " · " : ""}${SITE_TAB_LABEL[s.tab]}${s.approx ? " · approx. (town)" : ""}`,
      });
    });
  }
  return pins;
}
