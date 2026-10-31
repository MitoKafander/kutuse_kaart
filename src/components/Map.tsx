import { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, useMap, useMapEvents, Marker, Polyline } from 'react-leaflet';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import 'leaflet.markercluster';
import { LocateFixed, Lock, Plus, Minus } from 'lucide-react';
import { FRESH_HOURS, getNetPrice, hasDiscount, getCurrentPositionAsync, getBrand, localizeRegionName, stripRegionSuffix, formatPrice } from '../utils';
import { currencyForCountry, type CurrencyCode } from '../constants/countries';
import type { LoyaltyDiscounts } from '../utils';

type NativeMap<K, V> = globalThis.Map<K, V>;
const NativeMap = globalThis.Map;

// Fallback home view, used only until geolocation resolves (or if it's
// denied). Phase 65 makes it follow the user's country instead of always
// dropping a Latvian or Lithuanian driver into the middle of Estonia.
const ESTONIA_CENTER: [number, number] = [58.5953, 25.0136];

const BRAND_COLORS: Record<string, string> = {
  'Circle K':  '#e31937',
  'Neste':     '#009639',
  'Olerex':    '#f7941d',
  'Alexela':   '#0072ce',
  'Terminal':  '#8b5cf6',
};

function getBrandColor(name: string): string {
  return BRAND_COLORS[name] || '#6b7280';
}

function toRgba(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

// Create a tappable dot with a transparent hit area larger than the visible dot.
// This makes dots much easier to tap on phones without making them visually bigger.
const DOT_HIT_SIZE = 36;
// Invisible text supplied inside every custom-dot so Leaflet's outer
// .leaflet-marker-icon (role="button", tabindex=0) computes an accessible
// name from its descendants. Without this, axe/PSI flag the dots as
// "button without accessible name". Prefer the station's own name; fall
// back to the generic "Tankla" when a caller doesn't thread one through.
const SR_ONLY_STYLE = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function createDotIcon({
  fillColor,
  fillOpacity,
  visibleDiameter,
  strokeColor,
  strokeWidth = 0,
  stationId,
  // Stations OSM has no name for are stored with an empty name, so callers
  // pass `station.name || undefined` to let this default apply — a default
  // parameter only fires on undefined, and '' would leave the dot unlabelled.
  ariaLabel = 'Tankla',
}: {
  fillColor: string;
  fillOpacity: number;
  visibleDiameter: number;
  strokeColor?: string;
  strokeWidth?: number;
  stationId?: string | number;
  ariaLabel?: string;
}): L.DivIcon {
  const bg = toRgba(fillColor, fillOpacity);
  const border = strokeWidth > 0 && strokeColor
    ? `border: ${strokeWidth}px solid ${strokeColor};`
    : '';
  const sid = stationId != null ? ` data-sid="${String(stationId).replace(/"/g, '')}"` : '';
  const label = escapeHtml(ariaLabel);
  return L.divIcon({
    className: 'custom-dot',
    html: `<div${sid} style="
      width: ${DOT_HIT_SIZE}px; height: ${DOT_HIT_SIZE}px;
      display: flex; align-items: center; justify-content: center;
    "><span style="${SR_ONLY_STYLE}">${label}</span><div style="
      width: ${visibleDiameter}px; height: ${visibleDiameter}px;
      border-radius: 50%;
      background: ${bg};
      ${border}
      box-sizing: content-box;
      pointer-events: none;
    "></div></div>`,
    iconSize: [DOT_HIT_SIZE, DOT_HIT_SIZE],
    iconAnchor: [DOT_HIT_SIZE / 2, DOT_HIT_SIZE / 2],
  });
}

// Fixed-pixel location dot. Using a Marker with a divIcon instead of CircleMarker
// avoids the zoom-flicker — CircleMarker re-projects its center on every zoom
// animation frame, which made the dot jitter while the map zoomed.
const LOCATION_DOT_ICON = L.divIcon({
  className: 'user-location-dot',
  html: `<div style="
    width: 18px; height: 18px; border-radius: 50%;
    background: var(--color-primary);
    border: 2px solid white;
    box-shadow: 0 0 0 2px rgba(59,130,246,0.35), 0 2px 6px rgba(0,0,0,0.4);
  "></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function LocationTracker({ followMode, position, setPosition }: { followMode: string; position: [number, number] | null; setPosition: (pos: [number, number]) => void }) {
  const map = useMap();

  useEffect(() => {
    let watchActive = false;
    const startLocating = () => {
      if (watchActive) return;
      watchActive = true;
      map.locate({ watch: true, enableHighAccuracy: true });
    };

    const stopLocating = () => {
      if (!watchActive) return;
      watchActive = false;
      map.stopLocate();
    };

    const onLocationFound = (e: any) => {
      setPosition([e.latlng.lat, e.latlng.lng]);
    };

    map.on("locationfound", onLocationFound);

    let permissionResult: any = null;

    if (followMode !== 'off') {
      startLocating();
    } else if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' })
        .then(result => {
          permissionResult = result;
          if (result.state === 'granted') startLocating();
          result.onchange = () => {
             if (result.state === 'granted') startLocating();
             else stopLocating();
          };
        })
        .catch(() => {
          // Ignore Safari unsupported error
        });
    }

    return () => {
      map.off("locationfound", onLocationFound);
      stopLocating();
      if (permissionResult) permissionResult.onchange = null;
    };
  }, [map, setPosition, followMode]);

  return position === null ? null : (
    <Marker position={position} icon={LOCATION_DOT_ICON} interactive={false} keyboard={false} />
  );
}

// Single map-level click delegate. Resolves the clicked station by reading the
// data-sid attribute embedded in each dot/pill DivIcon's HTML. Having one
// stable listener instead of hundreds of per-marker handlers eliminates the
// "needs several clicks" flakiness caused by react-leaflet re-registering
// every marker's click handler on each render.
// Imperative cluster layer. Replaces react-leaflet-cluster, which re-rendered
// its child Markers on every Map render — even with stable icons that constant
// React reconciliation churned the cluster group's internal layer state and
// made first-clicks miss. Here we own a single L.markerClusterGroup and diff
// markers by id ourselves; the group's DOM never gets recreated unless
// stations are actually added or removed.
type ClusterMarkerSpec = { id: string; lat: number; lng: number; icon: L.DivIcon };

function ClusterLayer({
  markers,
  iconCreateFunction,
  refreshKey,
  cullOffscreen = false,
}: {
  markers: ClusterMarkerSpec[];
  /**
   * Keep only on-screen markers in the DOM. OFF by default, because the
   * April fix (0085d0f) turned it off: dropping and re-adding markers as you
   * pan made clicks miss in the old animated setup. But past zoom 11 clustering
   * is disabled, and with this off EVERY marker in the layer is a live DOM
   * node — Poland's 8,022 blocked the main thread 2 s on zoom-in and 1.5 s per
   * pan (4x CPU throttle). Now on for every country — see cullOffscreen in Map.
   */
  cullOffscreen?: boolean;
  iconCreateFunction: (cluster: any) => L.DivIcon;
  // When this changes, cluster icons are re-rendered without tearing down the
  // whole layer — used by Avastuskaart to redraw arc fills when the user's
  // contributed-station set changes or the discovery toggle flips.
  refreshKey?: string;
}) {
  const map = useMap();
  const groupRef = useRef<any>(null);
  const markerMapRef = useRef<NativeMap<string, L.Marker>>(new NativeMap());

  useEffect(() => {
    const group = (L as any).markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 40,
      disableClusteringAtZoom: 11,
      spiderfyOnMaxZoom: false,
      showCoverageOnHover: false,
      animate: false,
      animateAddingMarkers: false,
      removeOutsideVisibleBounds: cullOffscreen,
      iconCreateFunction,
    });
    map.addLayer(group);
    groupRef.current = group;
    const markerMap = markerMapRef.current;
    return () => {
      map.removeLayer(group);
      groupRef.current = null;
      markerMap.clear();
    };
  }, [map, iconCreateFunction, cullOffscreen]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const existing = markerMapRef.current;
    const incoming = new NativeMap<string, ClusterMarkerSpec>();
    for (const m of markers) incoming.set(m.id, m);

    const toRemove: L.Marker[] = [];
    for (const [id, marker] of existing) {
      if (!incoming.has(id)) {
        toRemove.push(marker);
        existing.delete(id);
      }
    }
    if (toRemove.length) group.removeLayers(toRemove);

    const toAdd: L.Marker[] = [];
    for (const spec of markers) {
      let marker = existing.get(spec.id);
      if (!marker) {
        marker = L.marker([spec.lat, spec.lng], {
          icon: spec.icon,
          bubblingMouseEvents: true,
          // Stash the station id on marker.options so iconCreateFunction can
          // tally contributed-vs-total without a closure over state.
          stationId: spec.id,
        } as any);
        existing.set(spec.id, marker);
        toAdd.push(marker);
      } else {
        if ((marker.options as any).icon !== spec.icon) marker.setIcon(spec.icon);
        (marker.options as any).stationId = spec.id;
      }
    }
    if (toAdd.length) group.addLayers(toAdd);
  }, [markers]);

  useEffect(() => {
    if (refreshKey === undefined) return;
    const group = groupRef.current;
    if (!group) return;
    // refreshClusters re-runs iconCreateFunction on existing clusters without
    // re-adding markers. Safe to call frequently; only touches cluster DOM.
    if (typeof group.refreshClusters === 'function') group.refreshClusters();
  }, [refreshKey]);

  return null;
}

function MapClickDelegate({
  stationsByIdRef,
  onSelectRef,
  selectedRef,
}: {
  stationsByIdRef: React.MutableRefObject<NativeMap<string, any>>;
  onSelectRef: React.MutableRefObject<(s: any | null) => void>;
  selectedRef: React.MutableRefObject<any | null>;
}) {
  // Deps are refs by design — their `.current` is mutated inline each render
  // elsewhere in this file. Re-creating `handlers` would reattach the Leaflet
  // click listener and reintroduce the first-click-lost bug on hard reload.
  const handlers = useMemo(() => ({
    click: (e: L.LeafletMouseEvent) => {
      const t = e.originalEvent?.target as HTMLElement | null;
      const sidEl = t?.closest?.('[data-sid]') as HTMLElement | null;
      if (sidEl) {
        const sid = sidEl.getAttribute('data-sid');
        if (sid) {
          const station = stationsByIdRef.current.get(sid);
          if (station) { onSelectRef.current(station); return; }
        }
      }
      if (selectedRef.current) onSelectRef.current(null);
    },
  }), [stationsByIdRef, onSelectRef, selectedRef]);
  useMapEvents(handlers);
  return null;
}

// Avastuskaart overlay: dim outline around every maakond, a thicker
// primary-colored outline around the focused one, and a fly-to on focus
// change. Lives under all markers (pane "overlayPane") so dots/pills stay
// clickable. `interactive: false` keeps mouse events passing through.
function DiscoveryRegionsLayer({
  geo,
  focusedMaakondId,
  isLight,
}: {
  geo: any | null;
  focusedMaakondId: number | null;
  isLight: boolean;
}) {
  const map = useMap();
  const layerRef = useRef<any>(null);

  const focusedStyle = useMemo(() => ({
    color: '#3b82f6',
    weight: 2.5,
    opacity: 0.95,
    fillColor: '#3b82f6',
    fillOpacity: 0.06,
  }), []);

  const baseStyle = useMemo(() => ({
    color: isLight ? '#1e3a8a' : '#60a5fa',
    weight: 1,
    opacity: isLight ? 0.4 : 0.5,
    fillOpacity: 0,
  }), [isLight]);

  useEffect(() => {
    if (!geo) return;
    const layer = L.geoJSON(geo, {
      interactive: false,
      style: baseStyle,
    });
    layer.addTo(map);
    layerRef.current = layer;
    return () => {
      map.removeLayer(layer);
      layerRef.current = null;
    };
  }, [geo, map, baseStyle]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.eachLayer((sublayer: any) => {
      const isFocused = sublayer.feature?.properties?.id === focusedMaakondId;
      sublayer.setStyle(isFocused ? focusedStyle : baseStyle);
      if (isFocused) sublayer.bringToFront();
    });
  }, [focusedMaakondId, baseStyle, focusedStyle]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer || focusedMaakondId == null) return;
    layer.eachLayer((sublayer: any) => {
      if (sublayer.feature?.properties?.id !== focusedMaakondId) return;
      const bounds = sublayer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [60, 60], animate: true, duration: 0.8 });
      }
    });
  }, [focusedMaakondId, map]);

  return null;
}

// Parish outlines overlay. Always loaded with the layer, but visibility is
// toggled by zoom: at country-scale zoom (<9) the 78 parish outlines add
// too much noise on top of the maakond outlines, so we hide them via Leaflet
// pane opacity and only fade them in as the user zooms closer. If a maakond
// is focused we still want to see its internal parish structure even if the
// user zoomed back out a bit, so we keep parishes of the focused maakond
// visible regardless of zoom.
function DiscoveryParishLayer({
  geo,
  focusedMaakondId,
  zoom,
  isLight,
  completedParishIds,
  emptyParishIds,
}: {
  geo: any | null;
  focusedMaakondId: number | null;
  zoom: number;
  isLight: boolean;
  completedParishIds?: Set<number> | null;
  /** Municipalities with no stations at all — nothing to collect, ever. */
  emptyParishIds?: Set<number> | null;
}) {
  const map = useMap();
  const layerRef = useRef<any>(null);

  const hiddenStyle = useMemo(() => ({ opacity: 0, fillOpacity: 0, weight: 0 }), []);
  const dimStyle = useMemo(() => ({
    color: isLight ? '#334155' : '#cbd5e1',
    weight: 1.2,
    opacity: 0.65,
    fillOpacity: 0,
    dashArray: '3,3',
  }), [isLight]);
  const focusedParishStyle = useMemo(() => ({
    color: isLight ? '#1e40af' : '#bfdbfe',
    weight: 1.6,
    opacity: 0.95,
    fillOpacity: 0,
    dashArray: '3,3',
  }), [isLight]);
  // Completed valds get a soft green wash — visible enough to feel like a
  // reward, subtle enough not to drown out the dot layer on top. Stroke and
  // fill intensities shift with the basemap so both themes read as "collected".
  const completedStyle = useMemo(() => ({
    color: isLight ? '#15803d' : '#4ade80',
    weight: 1.6,
    opacity: 0.95,
    fillColor: isLight ? '#22c55e' : '#4ade80',
    fillOpacity: isLight ? 0.18 : 0.22,
  }), [isLight]);
  // A municipality with no stations in it. It cannot be completed — the
  // progress maths skips it and it never enters completedParishIds — so
  // drawing it like a pending one told the user to go and collect something
  // that does not exist. Malta made this impossible to ignore: 31 of its 68
  // councils have no forecourt, 46% of the map. Estonia has 1 and Finland 5,
  // so the bug predates Malta; Malta just made it the majority case.
  //
  // Faint and SOLID: the dashes are what mark a tile as "collectable, pending",
  // so removing them is the signal that this one is not part of the game. Not
  // hidden altogether — that would leave 31 holes in a small dense country and
  // read as a broken map rather than an empty one.
  const emptyStyle = useMemo(() => ({
    color: isLight ? '#94a3b8' : '#64748b',
    weight: 0.8,
    opacity: 0.35,
    fillOpacity: 0,
  }), [isLight]);
  // Hover wash — deliberately lighter than completed so the two states read
  // as different kinds of highlight (reward vs "you're pointing at this").
  const hoverStyle = useMemo(() => ({
    color: isLight ? '#2563eb' : '#93c5fd',
    weight: 1.6,
    opacity: 0.9,
    fillColor: isLight ? '#3b82f6' : '#60a5fa',
    fillOpacity: isLight ? 0.10 : 0.14,
  }), [isLight]);

  // Refs let the mouseover/mouseout handlers read the current style set
  // without rebinding on every prop change — the layer is only created once
  // per `geo` load, but the styles + completion set change freely.
  const hoverStyleRef = useRef(hoverStyle);
  useEffect(() => { hoverStyleRef.current = hoverStyle; }, [hoverStyle]);
  const emptyParishIdsRef = useRef(emptyParishIds);
  useEffect(() => { emptyParishIdsRef.current = emptyParishIds; }, [emptyParishIds]);

  const baseStyleForRef = useRef<(sublayer: any) => any>(() => hiddenStyle);
  useEffect(() => {
    baseStyleForRef.current = (sublayer: any) => {
      const props = sublayer.feature?.properties;
      const inFocused = focusedMaakondId != null && props?.maakond_id === focusedMaakondId;
      const isCompleted = props?.id != null && completedParishIds?.has(props.id);
      const isEmpty = props?.id != null && emptyParishIds?.has(props.id);
      const showAtZoom = zoom >= 9;
      // Completed trumps focused trumps dim. Still gated by showAtZoom /
      // focused-maakond visibility — a country-scale wash of specks would be
      // noise, not reward.
      if (!showAtZoom && !inFocused) return hiddenStyle;
      if (isCompleted) return completedStyle;
      // Before the focused branch: focusing a county must not promote its
      // empty municipalities into looking collectable.
      if (isEmpty) return emptyStyle;
      if (inFocused) return focusedParishStyle;
      return dimStyle;
    };
  }, [zoom, focusedMaakondId, completedParishIds, emptyParishIds, hiddenStyle, completedStyle, focusedParishStyle, dimStyle, emptyStyle]);

  useEffect(() => {
    if (!geo) return;
    const HOLD_MS = 350;
    const layer = L.geoJSON(geo, {
      interactive: true,
      style: hiddenStyle,
      onEachFeature: (_feature, sublayer: any) => {
        // Per-sublayer hold state — one timer per vald so adjacent presses
        // don't cross-cancel. Leaflet fires `mousedown`/`mouseup` for touch
        // on paths too, so this covers desktop click-hold and mobile
        // tap-and-hold with the same code path.
        let holdTimer: ReturnType<typeof setTimeout> | null = null;
        let isHolding = false;
        let isOver = false;
        const clearTimer = () => {
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        };
        const applyBase = () => {
          sublayer.setStyle(baseStyleForRef.current(sublayer));
        };
        const applyHover = () => {
          const base = baseStyleForRef.current(sublayer);
          // Don't highlight valds that are currently hidden (zoomed out, not
          // in focused maakond) — the cursor would otherwise light up empty
          // space at country scale.
          if (!base || base.weight === 0) return false;
          // Nor a municipality with no stations: a hover wash is an invitation,
          // and there is nothing there to collect.
          if (emptyParishIdsRef.current?.has(sublayer.feature?.properties?.id)) return false;
          sublayer.setStyle(hoverStyleRef.current);
          return true;
        };

        sublayer.on('mouseover', () => { isOver = true; applyHover(); });
        sublayer.on('mouseout', () => {
          isOver = false;
          clearTimer();
          isHolding = false;
          applyBase();
        });
        sublayer.on('mousedown', () => {
          clearTimer();
          holdTimer = setTimeout(() => {
            holdTimer = null;
            if (applyHover()) isHolding = true;
          }, HOLD_MS);
        });
        sublayer.on('mouseup', () => {
          clearTimer();
          if (isHolding) {
            isHolding = false;
            // Desktop: finger-style click-hold ends with cursor still over,
            // so restore hover rather than dropping back to dim.
            if (isOver) applyHover(); else applyBase();
          }
        });
        // Pan-drag over a pressed polygon fires mousemove — cancel the
        // pending hold so a flick-pan doesn't leave a stray highlight on
        // whichever vald happened to be under the start of the gesture.
        sublayer.on('mousemove', () => { if (holdTimer) clearTimer(); });
      },
    });
    layer.addTo(map);
    layerRef.current = layer;
    return () => {
      map.removeLayer(layer);
      layerRef.current = null;
    };
  }, [geo, map, hiddenStyle]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.eachLayer((sublayer: any) => {
      sublayer.setStyle(baseStyleForRef.current(sublayer));
    });
  }, [zoom, focusedMaakondId, completedParishIds, dimStyle, focusedParishStyle, completedStyle, hiddenStyle]);

  return null;
}

// Labels for maakonnad / vallad on the Avastuskaart. A label renders only
// when the text comfortably fits inside the feature's bbox at the current
// zoom, which keeps country-scale views uncluttered (too small → hidden)
// and surfaces the name as the user zooms into a region (bbox grows →
// label fits). Irregular shapes use bbox as a rough proxy — fine enough
// given the 30% padding margin below.
function RegionLabelsLayer({
  geo,
  isLight,
  fontSize,
  fontWeight,
  featureVisible,
  widthRatio,
  heightRatio,
  progressByFeatureId,
}: {
  geo: any | null;
  isLight: boolean;
  fontSize: number;
  fontWeight: number;
  featureVisible?: (f: any, zoom: number) => boolean;
  widthRatio: number;
  heightRatio: number;
  // Optional per-feature {done,total} for a small count line under the name.
  // Only rendered for partial progress (skip 0/N and N/N — the fill conveys both).
  progressByFeatureId?: Map<number, { done: number; total: number }> | null;
}) {
  const map = useMap();
  const { t, i18n } = useTranslation();
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const fire = () => setTick(t => t + 1);
    map.on('zoomend', fire);
    map.on('moveend', fire);
    return () => {
      map.off('zoomend', fire);
      map.off('moveend', fire);
    };
  }, [map]);

  useEffect(() => {
    if (!geo) return;
    const group = L.layerGroup();
    group.addTo(map);
    layerRef.current = group;
    return () => {
      map.removeLayer(group);
      layerRef.current = null;
    };
  }, [geo, map]);

  useEffect(() => {
    const group = layerRef.current;
    if (!group || !geo) return;
    group.clearLayers();

    const zoom = map.getZoom();
    const viewBounds = map.getBounds();
    const textColor = isLight ? '#0f172a' : '#f1f5f9';
    const haloColor = isLight ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.95)';

    for (const f of geo.features || []) {
      const bb = f.properties?.bbox;
      const rawName: string | undefined = f.properties?.name;
      if (!bb || !rawName) continue;
      if (featureVisible && !featureVisible(f, zoom)) continue;

      // Two candidates: the full localised name, and the bare place name. The
      // full one is preferred (Estonia has always shown "Jõelähtme vald"), but
      // if it cannot fit inside the region's own shape we fall back to the
      // short form rather than dropping the label entirely. Without this every
      // Lithuanian label vanished — "Vilkaviškio rajono savivaldybė" is 30
      // characters and never fits, so 0 of 60 rendered.
      const fullName = localizeRegionName(rawName, t);
      const shortName = stripRegionSuffix(rawName);
      let name = fullName;

      const [minLng, minLat, maxLng, maxLat] = bb;
      const featBounds = L.latLngBounds([minLat, minLng], [maxLat, maxLng]);
      if (!viewBounds.intersects(featBounds)) continue;

      const pxSW = map.latLngToContainerPoint([minLat, minLng]);
      const pxNE = map.latLngToContainerPoint([maxLat, maxLng]);
      const pxWidth = Math.abs(pxNE.x - pxSW.x);
      const pxHeight = Math.abs(pxSW.y - pxNE.y);

      const featureId = f.properties?.id;
      const prog = progressByFeatureId && typeof featureId === 'number'
        ? progressByFeatureId.get(featureId) ?? null
        : null;
      // Show pill for every vald with at least one station — including 0/N
      // (nothing contributed yet) and N/N (fully collected). 0/0 valds stay
      // off since "0/0" is a meaningless signal.
      const hasProg = !!prog && prog.total > 0;
      const countText = hasProg ? `${prog!.done}/${prog!.total}` : '';

      // Pill dimensions. Cyan fraction-pill is deliberately unlike the blue
      // ring-around-circle cluster icons — different shape (rounded rect vs.
      // circle), different color, and the slash makes it read as "x of y"
      // rather than a single count.
      const countFontSize = 12;
      const pillPaddingH = 7;
      const pillPaddingV = 2;
      const pillMarginTop = 3;
      const pillTextWidth = countText.length * countFontSize * 0.62;
      const pillWidth = hasProg ? pillTextWidth + pillPaddingH * 2 : 0;
      const pillHeight = hasProg ? countFontSize + pillPaddingV * 2 + pillMarginTop : 0;

      const widthOf = (n: string) => n.length * fontSize * 0.56 + 6;
      // Shorten first if the full name alone cannot fit the shape's width.
      if (widthOf(fullName) > pxWidth * widthRatio && shortName !== fullName) {
        name = shortName;
      }
      const nameWidth = widthOf(name);
      const nameHeight = fontSize + 2;

      let showCount = hasProg;
      let approxWidth = Math.max(nameWidth, pillWidth);
      let approxHeight = nameHeight + pillHeight;

      // Graceful fallback: if the parish is too small to fit name + pill,
      // drop the pill so we don't lose the label entirely. Parish is still
      // visible as a colored polygon, just no fraction overlay.
      if (showCount && (approxWidth > pxWidth * widthRatio || approxHeight > pxHeight * heightRatio)) {
        showCount = false;
        approxWidth = nameWidth;
        approxHeight = nameHeight;
      }

      if (approxWidth > pxWidth * widthRatio) continue;
      if (approxHeight > pxHeight * heightRatio) continue;

      const center: L.LatLngExpression = [(minLat + maxLat) / 2, (minLng + maxLng) / 2];
      const countLine = showCount
        ? `<div style="margin-top:${pillMarginTop}px;padding:${pillPaddingV}px ${pillPaddingH}px;background:rgba(6,182,212,0.95);color:#ffffff;font-size:${countFontSize}px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:0.3px;border-radius:10px;line-height:1.25;box-shadow:0 1px 3px rgba(0,0,0,0.4);border:1px solid rgba(255,255,255,0.25);">${countText}</div>`
        : '';
      const icon = L.divIcon({
        className: 'region-label',
        html: `<div style="display:flex;flex-direction:column;align-items:center;white-space:nowrap;user-select:none;pointer-events:none;line-height:1;"><span style="color:${textColor};font-size:${fontSize}px;font-weight:${fontWeight};letter-spacing:0.2px;text-shadow:0 0 3px ${haloColor},0 0 3px ${haloColor},0 0 3px ${haloColor};">${name}</span>${countLine}</div>`,
        iconSize: [approxWidth, approxHeight],
        iconAnchor: [approxWidth / 2, approxHeight / 2],
      });
      L.marker(center, { icon, interactive: false, keyboard: false }).addTo(group);
    }
  }, [geo, tick, isLight, map, featureVisible, fontSize, fontWeight, widthRatio, heightRatio, i18n.language, t, progressByFeatureId]);

  return null;
}

function StationPanController({ station, hasPriceLabels }: { station: any | null, hasPriceLabels: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (station && station.latitude && station.longitude) {
      const currentZoom = map.getZoom();

      const ZOOM_THRESHOLD = 12;
      const isAlreadyZoomedIn = currentZoom >= ZOOM_THRESHOLD;

      const mapHeight = map.getSize().y;
      const pixelOffset = mapHeight * 0.25;

      if (isAlreadyZoomedIn) {
        const targetPoint = map.project([station.latitude, station.longitude], currentZoom);
        targetPoint.y += pixelOffset;
        const adjusted = map.unproject(targetPoint, currentZoom);
        map.panTo(adjusted, { animate: true, duration: 0.8 });
      } else {
        const targetZoom = hasPriceLabels ? 15 : 14;
        const targetPoint = map.project([station.latitude, station.longitude], targetZoom);
        targetPoint.y += pixelOffset;
        const adjusted = map.unproject(targetPoint, targetZoom);
        map.setView(adjusted, targetZoom, { animate: false });
      }
    }
  }, [station, map, hasPriceLabels]);
  return null;
}

// Tracks the current viewport bounds so top-N pills are recomputed only for
// stations visible on screen. Debounced to avoid thrashing during pans.
/**
 * Where the user last had the map. Read by the station cache, which keeps only
 * the stations near here — see App.tsx. Written from the viewport tracker's
 * existing debounce rather than a listener of its own, and only when the map
 * has actually moved a couple of kilometres, so panning does not hammer
 * localStorage synchronously on a slow phone.
 */
export const MAP_CENTRE_KEY = 'kyts:map-centre';
let lastWrittenCentre: { lat: number; lon: number } | null = null;
function rememberMapCentre(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  if (lastWrittenCentre) {
    // ~2 km, in degrees, without pulling in a distance helper for a threshold.
    const moved = Math.abs(lat - lastWrittenCentre.lat) > 0.02
      || Math.abs(lon - lastWrittenCentre.lon) > 0.04;
    if (!moved) return;
  }
  lastWrittenCentre = { lat, lon };
  try { localStorage.setItem(MAP_CENTRE_KEY, JSON.stringify({ lat, lon })); }
  catch { /* private mode / quota */ }
}

function ViewportBoundsTracker({ onChange }: { onChange: (b: L.LatLngBounds, zoom: number, map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => {
    // Force Leaflet to recompute container size after mount — without this,
    // hard reloads can leave the click→lat/lng projection off until the
    // first user interaction, so the first marker tap misses.
    map.invalidateSize();
    const t1 = setTimeout(() => map.invalidateSize(), 100);
    const t2 = setTimeout(() => map.invalidateSize(), 500);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => onChange(map.getBounds(), map.getZoom(), map), 150);
    };
    fire();
    map.on('moveend', fire);
    map.on('zoomend', fire);
    return () => {
      if (timer) clearTimeout(timer);
      clearTimeout(t1);
      clearTimeout(t2);
      map.off('moveend', fire);
      map.off('zoomend', fire);
    };
  }, [map, onChange]);
  return null;
}

const FUEL_SHORT: Record<string, string> = {
  'Bensiin 95': '95', 'Bensiin 98': '98', 'Diisel': 'D', 'LPG': 'LPG',
};

interface PillRow { fuelType: string; price: number; grossPrice: number; isFresh: boolean; isCheapest: boolean; discounted: boolean; ageLabel: string; }

// Compact age for a stale pill row ("7 t", "3 p" in Estonian; "7h", "3d" in
// English). Intl's narrow units localise it with no new translation keys.
const ageFormatters: Record<string, Intl.NumberFormat> = {};
function shortAgeLabel(ageMs: number, lang: string): string {
  const hours = ageMs / 3_600_000;
  const unit = hours < 48 ? 'hour' : 'day';
  const key = `${lang}|${unit}`;
  const fmt = ageFormatters[key] ??= new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'narrow' });
  return fmt.format(unit === 'hour' ? Math.floor(hours) : Math.round(hours / 24));
}

// Create a Waze-style price label DivIcon. Supports multi-row content
// (one row per fuel type) so a station that ranks in top-N for multiple
// fuels shows all of them stacked in a single pill.
function createPriceIcon(
  rows: PillRow[],
  isSelected: boolean,
  isLightMap: boolean,
  brandName: string,
  showFuelLabel: boolean,
  stationId: string | number | undefined,
  // The station's own currency. Pills are cached per station id and a station
  // never changes country, so this stays out of the pill hash.
  currency: CurrencyCode,
): L.DivIcon {
  const brandColor = getBrandColor(brandName);
  const anyCheapest = rows.some(r => r.isCheapest);

  let bgColor = isLightMap ? 'rgba(255, 255, 255, 0.92)' : 'rgba(30, 34, 44, 0.92)';
  let borderColor = isLightMap ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.15)';
  const textColor = isLightMap ? '#1a1d24' : '#ffffff';
  let shadow = '0 2px 8px rgba(0,0,0,0.4)';

  if (anyCheapest) {
    bgColor = 'rgba(250, 204, 21, 0.95)';
    borderColor = 'rgba(250, 204, 21, 0.6)';
    shadow = '0 2px 12px rgba(250, 204, 21, 0.4)';
  }

  // Stale = older than FRESH_HOURS. A dashed border reads as "check this" at a
  // glance on every pill, including the yellow cheapest one, where the amber
  // border alone used to be suppressed (and every pill is yellow when zoomed
  // out without a fuel filter).
  const anyStale = rows.some(r => !r.isFresh);
  if (anyStale) {
    borderColor = anyCheapest ? 'rgba(26, 26, 46, 0.55)' : 'rgba(245, 158, 11, 0.75)';
  }
  const borderWidth = anyStale ? 1.5 : 1;
  const borderStyle = anyStale ? 'dashed' : 'solid';

  if (isSelected) {
    const ringColor = isLightMap ? 'rgba(0,0,0,0.4)' : 'rgba(255,255,255,0.6)';
    shadow = `0 0 0 3px ${ringColor}, ` + shadow;
  }

  const rowsHtml = rows.map(r => {
    const priceStr = formatPrice(r.price, currency);
    const rowColor = anyCheapest ? '#1a1a2e' : textColor;
    const fuelBadge = showFuelLabel
      ? `<span style="font-size:10px;font-weight:700;color:${rowColor};opacity:0.6;margin-right:4px;min-width:18px;">${FUEL_SHORT[r.fuelType] ?? r.fuelType}</span>`
      : '';
    const grossStrike = r.discounted
      ? `<span style="font-size:10px;font-weight:500;color:${rowColor};opacity:0.55;text-decoration:line-through;margin-left:3px;">${formatPrice(r.grossPrice, currency)}</span>`
      : '';
    const ageBadge = !r.isFresh && r.ageLabel
      ? `<span style="font-size:9px;font-weight:600;color:${rowColor};opacity:0.8;margin-left:2px;white-space:nowrap;">${r.ageLabel}</span>`
      : '';
    const cardBadge = r.discounted
      ? `<span style="font-size:9px;font-weight:700;color:${anyCheapest ? '#1a1a2e' : '#f59e0b'};margin-left:2px;">★</span>`
      : '';
    return `<div style="display:flex;align-items:center;gap:5px;opacity:${r.isFresh ? 1 : 0.55};line-height:1.1;">
      <div style="width:6px;height:6px;border-radius:50%;background:${brandColor};flex-shrink:0;"></div>
      ${fuelBadge}
      <span style="font-size:12px;font-weight:600;color:${rowColor};letter-spacing:0.2px;">${priceStr}</span>
      ${cardBadge}${grossStrike}${ageBadge}
    </div>`;
  }).join('');

  // Sized iconSize so Leaflet computes a real clickable hit area. Pills auto-size
  // their width via inline-flex, but Leaflet needs a concrete box to register clicks
  // — using [0,0] previously made the pill effectively un-clickable on desktop and
  // required multiple taps on mobile (first click hit the map, second hit the pill).
  const rowHeight = 16;
  const iconW = 96;
  const iconH = 8 + rows.length * rowHeight;
  const sid = stationId != null ? ` data-sid="${String(stationId).replace(/"/g, '')}"` : '';
  return L.divIcon({
    className: 'custom-marker',
    html: `<div${sid} style="
      display: inline-flex; flex-direction: column; gap: 2px;
      background: ${bgColor};
      border: ${borderWidth}px ${borderStyle} ${borderColor};
      border-radius: 12px;
      padding: 4px 10px 4px 6px;
      box-shadow: ${shadow};
      white-space: nowrap;
      font-family: 'Outfit', sans-serif;
      cursor: pointer;
    ">${rowsHtml}</div>`,
    iconSize: [iconW, iconH],
    iconAnchor: [iconW / 2, iconH / 2],
  });
}

// Flies to a country's home view when the active country changes.
//
// MapContainer's `center`/`zoom` are read once at mount, so switching country
// used to leave a Latvian looking at Estonia until they panned there
// themselves. Skips the very first run: on mount the map is already at
// homeCenter, and flying then would fight the GPS locate that usually follows.
function CountryHomeFlyTo({ country, center, zoom }: { country: string; center: [number, number]; zoom: number }) {
  const map = useMap();
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (previous.current !== null && previous.current !== country) {
      map.flyTo(center, zoom, { duration: 0.8 });
    }
    previous.current = country;
  }, [country, center, zoom, map]);
  return null;
}

const DOWNVOTE_THRESHOLD = -3;


// Custom cluster icon. Cache by (size, count) so MCG reuses the same DivIcon
// instance across re-renders instead of rebuilding the cluster DOM mid-click.
const clusterIconCache = new NativeMap<string, L.DivIcon>();
function createClusterIcon(cluster: any) {
  const count = cluster.getChildCount();
  const size = count < 10 ? 30 : count < 30 ? 36 : 42;
  const key = `${size}|${count}`;
  const cached = clusterIconCache.get(key);
  if (cached) return cached;
  const icon = L.divIcon({
    html: `<div style="
      width: ${size}px; height: ${size}px; border-radius: 50%;
      background: rgba(59, 130, 246, 0.28);
      border: 1px solid rgba(59, 130, 246, 0.5);
      color: rgba(255,255,255,0.9); font-size: 12px; font-weight: 600;
      display: flex; align-items: center; justify-content: center;
      font-family: 'Outfit', sans-serif;
      box-shadow: 0 1px 2px rgba(0,0,0,0.15);
    ">${count}</div>`,
    className: 'custom-cluster',
    iconSize: L.point(size, size),
    iconAnchor: L.point(size / 2, size / 2),
  });
  clusterIconCache.set(key, icon);
  return icon;
}

// Discovery-mode cluster icon: same base circle, but wrapped in a conic-gradient
// ring that shows (contributed / total) within the cluster. We can't close
// over contributedStationIds because MCG caches the iconCreateFunction in its
// options, so we read from a module-level ref that's updated on every render.
const discoveryContributedRef: { current: Set<string> } = { current: new Set() };
const discoveryClusterIconCache = new NativeMap<string, L.DivIcon>();
function createDiscoveryClusterIcon(cluster: any) {
  const count = cluster.getChildCount();
  const children = cluster.getAllChildMarkers() as Array<{ options: any }>;
  let collected = 0;
  const contributed = discoveryContributedRef.current;
  for (const m of children) {
    const sid = m.options?.stationId;
    if (sid && contributed.has(String(sid))) collected += 1;
  }
  const size = count < 10 ? 30 : count < 30 ? 36 : 42;
  const outer = size + 10;
  const pct = count > 0 ? Math.round((collected / count) * 100) : 0;
  const key = `${size}|${count}|${collected}`;
  const cached = discoveryClusterIconCache.get(key);
  if (cached) return cached;
  const icon = L.divIcon({
    html: `<div style="
      width: ${outer}px; height: ${outer}px; border-radius: 50%;
      background: conic-gradient(#3b82f6 ${pct}%, rgba(255,255,255,0.14) 0);
      padding: 5px; box-sizing: border-box;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 1px 2px rgba(0,0,0,0.2);
    "><div style="
      width: 100%; height: 100%; border-radius: 50%;
      background: rgba(30, 41, 59, 0.88);
      color: rgba(255,255,255,0.95); font-size: 12px; font-weight: 600;
      display: flex; align-items: center; justify-content: center;
      font-family: 'Outfit', sans-serif;
    ">${count}</div></div>`,
    className: 'custom-cluster discovery-cluster',
    iconSize: L.point(outer, outer),
    iconAnchor: L.point(outer / 2, outer / 2),
  });
  discoveryClusterIconCache.set(key, icon);
  return icon;
}

const FUEL_TYPES_ALL = ["Bensiin 95", "Bensiin 98", "Diisel", "LPG"];
const DEFAULT_FUELS = ["Bensiin 95", "Bensiin 98", "Diisel"];
const TOP_N_PER_FUEL = 3;

export function Map({
  stations,
  prices,
  allVotes,
  onStationSelect,
  focusedFuelType,
  maxPriceAgeHours,
  highlightCheapest,
  showStaleDemo = false,
  selectedStation,
  mapStyle,
  dotStyle,
  showClusters,
  hideEmptyDots = false,
  loyaltyDiscounts = {},
  applyLoyalty = false,
  routePolyline = null,
  onUserLocationChange,
  showDiscoveryMap = false,
  contributedStationIds,
  focusedMaakondId = null,
  focusedMaakondStationIds = null,
  maakondGeo = null,
  parishGeo = null,
  completedParishIds = null,
  parishProgress = null,
  emptyParishIds = null,
  homeCenter = ESTONIA_CENTER,
  homeZoom = 7,
  activeCountry = 'EE',
}: {
  stations: any[],
  prices: any[],
  allVotes: any[],
  onStationSelect: (s: any) => void,
  focusedFuelType: string | null,
  /** Hide any price older than this many hours. Infinity = show every price. */
  maxPriceAgeHours: number,
  highlightCheapest: boolean,
  showStaleDemo?: boolean,
  selectedStation: any | null,
  mapStyle: 'dark' | 'light',
  dotStyle: 'info' | 'brand',
  showClusters: boolean,
  hideEmptyDots?: boolean,
  loyaltyDiscounts?: LoyaltyDiscounts,
  applyLoyalty?: boolean,
  routePolyline?: [number, number][] | null,
  onUserLocationChange?: (loc: { lat: number; lon: number } | null) => void,
  showDiscoveryMap?: boolean,
  contributedStationIds?: Set<string>,
  focusedMaakondId?: number | null,
  focusedMaakondStationIds?: Set<string> | null,
  maakondGeo?: any | null,
  parishGeo?: any | null,
  completedParishIds?: Set<number> | null,
  parishProgress?: Map<number, { done: number; total: number }> | null,
  /** Municipalities with zero stations — drawn, but not as pending work. */
  emptyParishIds?: Set<number> | null,
  /** First view before geolocation resolves — the active country's home box. */
  homeCenter?: [number, number],
  homeZoom?: number,
  /** Changing this flies the map to the new country's home box. */
  activeCountry?: string,
}) {
  const { i18n } = useTranslation();
  // In discovery mode the "cheapest highlight" would collapse the map to a
  // single dot, which breaks the whole footprint view. Force it off here
  // rather than reaching back up the prop chain, so other modes keep the
  // user's toggle intact.
  const effectiveHighlightCheapest = showDiscoveryMap ? false : highlightCheapest;

  const parishLabelVisible = useCallback(
    (f: any, z: number) =>
      z >= 9 || (focusedMaakondId != null && f.properties?.maakond_id === focusedMaakondId),
    [focusedMaakondId]
  );

  // When a maakond is focused, restrict the working set so all downstream
  // memos (pill candidates, dot lists, cluster markers) re-derive against
  // only that maakond's stations. Cheaper than post-filtering five layers.
  const workingStations = useMemo(() => {
    if (!showDiscoveryMap || !focusedMaakondStationIds) return stations;
    return stations.filter(s => focusedMaakondStationIds.has(String(s.id)));
  }, [stations, showDiscoveryMap, focusedMaakondStationIds]);
  // See ClusterLayer's cullOffscreen. On for every country since 2026-09-28:
  // it started as a >2,000-station rule for PL/SE/NO, and the April click
  // problem it was guarding against did not come back (animations are off
  // now, which was the other half of that bug) — verified by clicking markers
  // after pans in EE and PL. One rule everywhere is simpler and every
  // country gets the cheaper DOM.
  const cullOffscreen = true;
  // Keep the module-level ref read by the discovery cluster icon function in
  // sync with the latest prop — iconCreateFunction is cached inside MCG so we
  // can't close over props the normal React way.
  discoveryContributedRef.current = contributedStationIds || new Set();
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  useEffect(() => {
    onUserLocationChange?.(userLocation ? { lat: userLocation[0], lon: userLocation[1] } : null);
  }, [userLocation, onUserLocationChange]);

  // Defer adding the ~500 station markers until after the first paint so the
  // LCP tile lands without competing for main-thread work. Leaflet inserts
  // divIcons synchronously, which on a throttled mobile CPU stalls the paint
  // queue for 300-600ms after tiles arrive (webpagetest: "LCP occurred 639ms
  // after image request ended"). Double-rAF = "after the browser commits one
  // frame"; on the second frame we flip markersReady so the marker layers
  // mount and Leaflet builds their DOM in the next idle slice.
  const [markersReady, setMarkersReady] = useState(false);
  useEffect(() => {
    let canceled = false;
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!canceled) setMarkersReady(true);
      });
    });
    return () => { canceled = true; cancelAnimationFrame(id); };
  }, []);

  const stationsById = useMemo(() => {
    const m: NativeMap<string, any> = new NativeMap();
    for (const s of workingStations) m.set(String(s.id), s);
    return m;
  }, [workingStations]);

  const stationsByIdRef = useRef(stationsById);
  stationsByIdRef.current = stationsById;

  const onStationSelectRef = useRef(onStationSelect);
  onStationSelectRef.current = onStationSelect;

  const selectedStationRef = useRef<any | null>(null);
  selectedStationRef.current = selectedStation;

  // Faded/fresh icons only depend on dotStyle + mapStyle. Cache per visual
  // state so Marker icon prop stays referentially stable across re-renders —
  // otherwise react-leaflet calls setIcon() which rebuilds the DOM element
  // and clicks land on air while the element is being replaced.
  // Deps are used as cache keys (not consumed inside the factory) — the lint rule flags them as unnecessary, but they are how we invalidate the cache.
  /* eslint-disable react-hooks/exhaustive-deps */
  const fadedIconCache = useMemo(() => new NativeMap<string, L.DivIcon>(), [dotStyle, mapStyle]);
  const freshIconCache = useMemo(() => new NativeMap<string, L.DivIcon>(), [dotStyle, mapStyle]);
  // Separate caches for discovery mode keep the natural caches untouched so
  // toggling the mode off returns the map to pixel-identical rendering.
  const discoveryFadedCache = useMemo(() => new NativeMap<string, L.DivIcon>(), [dotStyle, mapStyle]);
  const discoveryFreshCache = useMemo(() => new NativeMap<string, L.DivIcon>(), [dotStyle, mapStyle]);
  /* eslint-enable react-hooks/exhaustive-deps */
  // Pills depend on actual price rows too, so we key by stationId and keep a
  // content hash on the entry — icon is rebuilt only if rows/selection/fuel
  // filter actually change, not on every map re-render.
  const pillIconCacheRef = useRef<NativeMap<string, { hash: string; icon: L.DivIcon }>>(new NativeMap());
  useEffect(() => { pillIconCacheRef.current.clear(); }, [mapStyle]);
  const [followMode, setFollowMode] = useState<'off' | 'located' | 'locked'>('off');
  const [viewportBounds, setViewportBounds] = useState<L.LatLngBounds | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(7);
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);

  // Drop the {r} retina suffix so we always fetch @1x (256×256) PNG tiles
  // instead of @2x (512×512). CartoCDN doesn't serve WebP, so @2x was
  // costing ~350 KiB per viewport on LCP-critical paths (PSI called out
  // 348 KiB savings). Basemap detail is sparse — label sharpness comes
  // from the marker overlays, not the raster.
  // CARTO now watermarks keyless tiles "API KEY REQUIRED" (2026). Free key
  // from carto.com/basemaps/apikey, passed as ?key=. Must stay in sync with
  // the LCP tile preload in index.html or the preload is wasted.
  const tileKey = import.meta.env.VITE_CARTO_KEY ? `?key=${import.meta.env.VITE_CARTO_KEY}` : '';
  const tileUrl = mapStyle === 'dark'
    ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png${tileKey}`
    : `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png${tileKey}`;

  // Per-fuel most-recent valid price per station (applies freshness + vote filters).
  // Newest price per (station, fuel), indexed ONCE per prices/votes change.
  //
  // This used to be done inside the loop below: for every station, for every
  // fuel, a full `prices.filter()` plus three separate scans of `allVotes`.
  // At 1,772 stations and 8,634 prices that is ~61M comparisons, and the
  // freshness slider re-ran the whole thing on every drag step. Indexing first
  // makes the slider's own work O(stations x fuels) map lookups.
  //
  // `reportedMs` picks the winning row (newest report wins, exactly as the old
  // sort did); `effectiveMs` carries max(reported, latest upvote) and is what
  // age is measured from, so a re-upvoted price counts as refreshed.
  const priceIndexByStation = useMemo(() => {
    const score: NativeMap<string, number> = new NativeMap();
    const latestUpvoteMs: NativeMap<string, number> = new NativeMap();
    for (const v of allVotes) {
      const cur = score.get(v.price_id) ?? 0;
      if (v.vote_type === 'up') {
        score.set(v.price_id, cur + 1);
        const t = new Date(v.created_at).getTime();
        const prev = latestUpvoteMs.get(v.price_id);
        if (prev === undefined || t > prev) latestUpvoteMs.set(v.price_id, t);
      } else if (v.vote_type === 'down') {
        score.set(v.price_id, cur - 1);
      }
    }

    const byStation: NativeMap<string, NativeMap<string, { price: number; reportedMs: number; effectiveMs: number; score: number }>> = new NativeMap();
    for (const p of prices) {
      if (!p.station_id) continue;
      const reportedMs = new Date(p.reported_at).getTime();
      let inner = byStation.get(p.station_id);
      if (!inner) { inner = new NativeMap(); byStation.set(p.station_id, inner); }
      const cur = inner.get(p.fuel_type);
      if (cur && cur.reportedMs >= reportedMs) continue;
      const up = latestUpvoteMs.get(p.id);
      inner.set(p.fuel_type, {
        price: p.price,
        reportedMs,
        effectiveMs: up !== undefined && up > reportedMs ? up : reportedMs,
        score: score.get(p.id) ?? 0,
      });
    }
    return byStation;
  }, [prices, allVotes]);

  // isFresh is carried for pill styling. Absent if no showable price for that fuel.
  const freshPriceByStationFuel = useMemo(() => {
    const nowMs = Date.now();
    const maxAgeMs = maxPriceAgeHours * 3_600_000;
    const freshMs = FRESH_HOURS * 3_600_000;
    const map: NativeMap<string, NativeMap<string, { price: number; isFresh: boolean; ageMs: number }>> = new NativeMap();
    for (const station of workingStations) {
      const indexed = priceIndexByStation.get(station.id);
      if (!indexed) continue;
      const inner: NativeMap<string, { price: number; isFresh: boolean; ageMs: number }> = new NativeMap();
      for (const ft of FUEL_TYPES_ALL) {
        const entry = indexed.get(ft);
        if (!entry) continue;
        if (entry.score <= DOWNVOTE_THRESHOLD) continue;
        const ageMs = nowMs - entry.effectiveMs;
        // The freshness slider owns the cutoff. It defaults to EXPIRY_HOURS,
        // the fixed limit this used to hardcode, so nothing changes until the
        // user drags it. showStaleDemo still overrides for the styling demo.
        if (!showStaleDemo && ageMs > maxAgeMs) continue;
        inner.set(ft, { price: entry.price, isFresh: ageMs <= freshMs, ageMs });
      }
      if (inner.size > 0) map.set(station.id, inner);
    }
    return map;
  }, [workingStations, priceIndexByStation, maxPriceAgeHours, showStaleDemo]);

  // Top-N cheapest stations per fuel type within the current viewport bounds.
  // Zoom-gated: when no fuel filter and zoomed out (<12), collapse each station's
  // rows to the single cheapest fuel so pills stay readable.
  const pillRowsByStation = useMemo(() => {
    const result: NativeMap<string, PillRow[]> = new NativeMap();
    const fuels = focusedFuelType ? [focusedFuelType] : DEFAULT_FUELS;

    fuels.forEach(ft => {
      const candidates: { stationId: string; brand: string; gross: number; net: number; isFresh: boolean; ageMs: number; discounted: boolean }[] = [];
      workingStations.forEach(station => {
        if (viewportBounds && !viewportBounds.contains([station.latitude, station.longitude])) return;
        const data = freshPriceByStationFuel.get(station.id)?.get(ft);
        if (!data) return;
        const brand = getBrand(station.name);
        const net = getNetPrice(data.price, brand, loyaltyDiscounts, applyLoyalty);
        candidates.push({
          stationId: station.id,
          brand,
          gross: data.price,
          net,
          isFresh: data.isFresh,
          ageMs: data.ageMs,
          discounted: hasDiscount(brand, loyaltyDiscounts, applyLoyalty),
        });
      });
      candidates.sort((a, b) => a.net - b.net);
      const topN = candidates.slice(0, TOP_N_PER_FUEL);
      topN.forEach((c, i) => {
        const rows = result.get(c.stationId) || [];
        rows.push({
          fuelType: ft,
          price: c.net,
          grossPrice: c.gross,
          isFresh: c.isFresh,
          isCheapest: i === 0,
          discounted: c.discounted,
          ageLabel: c.isFresh ? '' : shortAgeLabel(c.ageMs, i18n.language),
        });
        result.set(c.stationId, rows);
      });
    });

    // Collapse to single cheapest row when zoomed out without a fuel filter.
    if (!focusedFuelType && zoomLevel < 12) {
      result.forEach((rows, stationId) => {
        const cheapest = rows.reduce((m, r) => (r.price < m.price ? r : m), rows[0]);
        result.set(stationId, [{ ...cheapest, isCheapest: true }]);
      });
    }

    return result;
  }, [workingStations, freshPriceByStationFuel, focusedFuelType, viewportBounds, loyaltyDiscounts, applyLoyalty, zoomLevel, i18n.language]);

  // Split markers: stations that earned pill rows get pills; others get dots.
  // `highlightCheapest` (when focused fuel): keep only the single cheapest station.
  const pillStations: { station: any; rows: PillRow[] }[] = [];
  const dotStations: { station: any; isFresh: boolean; isCheapest: boolean; hasFuelData: boolean }[] = [];

  workingStations.forEach(station => {
    const rows = pillRowsByStation.get(station.id);
    if (rows && rows.length > 0) {
      if (effectiveHighlightCheapest && focusedFuelType && !rows[0].isCheapest) {
        // hide non-cheapest in highlight mode
        return;
      }
      pillStations.push({ station, rows });
      return;
    }
    if (effectiveHighlightCheapest && focusedFuelType) return;
    // Determine dot freshness based on most relevant fuel data (for brand/info styling)
    const fuelMap = freshPriceByStationFuel.get(station.id);
    const hasFuelData = !!fuelMap && fuelMap.size > 0;
    let isFresh = false;
    if (hasFuelData && focusedFuelType) {
      const d = fuelMap!.get(focusedFuelType);
      if (d) isFresh = d.isFresh;
    } else if (hasFuelData) {
      isFresh = Array.from(fuelMap!.values()).some(v => v.isFresh);
    }
    dotStations.push({ station, isFresh, isCheapest: false, hasFuelData });
  });

  // Pixel-level overlap collision: demote the more expensive pill of each overlapping pair to a dot.
  const visiblePillStations = useMemo(() => {
    if (!mapInstance) return pillStations;
    const PILL_W = 78;
    const rowHeight = 20;
    type P = { entry: typeof pillStations[number]; x: number; y: number; w: number; h: number; cheapestPrice: number; isFresh: boolean };
    const placed: P[] = pillStations
      .map(e => {
        const pt = mapInstance.latLngToContainerPoint([e.station.latitude, e.station.longitude]);
        const h = 12 + e.rows.length * rowHeight;
        const cheapest = e.rows.reduce((m, r) => Math.min(m, r.price), Infinity);
        const anyFresh = e.rows.some(r => r.isFresh);
        return { entry: e, x: pt.x, y: pt.y, w: PILL_W, h, cheapestPrice: cheapest, isFresh: anyFresh };
      })
      .sort((a, b) => a.cheapestPrice - b.cheapestPrice);

    const kept: P[] = [];
    const demoted = new Set<string>();
    for (const cand of placed) {
      const collides = kept.some(k =>
        Math.abs(cand.x - k.x) < (cand.w + k.w) / 2 &&
        Math.abs(cand.y - k.y) < (cand.h + k.h) / 2
      );
      if (collides) demoted.add(cand.entry.station.id);
      else kept.push(cand);
    }
    if (demoted.size === 0) return pillStations;
    const demotedStations = pillStations.filter(e => demoted.has(e.station.id));
    demotedStations.forEach(e => {
      dotStations.push({ station: e.station, isFresh: e.rows.some(r => r.isFresh), isCheapest: false, hasFuelData: true });
    });
    return pillStations.filter(e => !demoted.has(e.station.id));
    // dotStations is intentionally a mutable side-channel from the forEach above; tracking it would defeat memoisation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pillStations, mapInstance, zoomLevel, viewportBounds]);

  // In discovery mode we override hideEmptyDots: the whole point of
  // Avastuskaart is to see which stations are still waiting to be collected,
  // which includes stations that have no price data yet.
  const fadedDots = (hideEmptyDots && !showDiscoveryMap) ? [] : dotStations.filter(d => !d.hasFuelData);
  const freshDots = dotStations.filter(d => d.hasFuelData);

  // Discovery mode splits dots by "has this user ever contributed here"
  // instead of by freshness. Both groups feed the same cluster layer so arc
  // fills represent contributed-vs-total within the cluster. Source from
  // workingStations directly — the pill/dot split above would drop stations
  // with fresh prices at zoom-in, and pills are hidden in discovery mode.
  const contributedSet = useMemo(() => contributedStationIds || new Set<string>(), [contributedStationIds]);
  const discoveryDots = showDiscoveryMap
    ? workingStations.map(station => ({
        station,
        // Any country: this dot means "you have priced this station". The EE
        // gate here predates the Baltic expansion — with it, a Latvian could
        // submit a price and watch the dot stay grey forever, which is the
        // entire collecting loop failing silently.
        isContributed: contributedSet.has(String(station.id)),
      }))
    : [];

  // The UNCLUSTERED path ("Group nearby stations" off) renders each dot as a
  // React <Marker>, which ClusterLayer's cullOffscreen never sees — so with
  // clustering off, Poland put all 8,022 back into the DOM, in the normal view
  // and the Avastuskaart alike. Same rule, same threshold: big catalogues keep
  // only dots within the viewport plus half a screen of margin, so a short
  // pan never uncovers an empty band. The selected station always stays.
  // Only these render lists are culled; the cluster layers above need every
  // dot, or their counts would describe the screen instead of the country.
  const cullBounds = cullOffscreen && viewportBounds ? viewportBounds.pad(0.5) : null;
  const inDom = <T extends { station: any }>(dots: T[]): T[] => cullBounds
    ? dots.filter(d => String(d.station.id) === String(selectedStation?.id)
        || cullBounds.contains([d.station.latitude, d.station.longitude]))
    : dots;

  const isLight = mapStyle === 'light';

  // No-data stations render as hollow rings — same visual language as the
  // Avastuskaart "unvisited" state, which gives a clear at-a-glance "no
  // prices here" signal without competing with gray brand colors (Hepa).
  const getFadedIcon = (station: any, isSelected: boolean): L.DivIcon => {
    const ringColor = isLight ? '#0f172a' : '#ffffff';
    const key = `ring|${ringColor}|${isSelected ? 1 : 0}|${String(station.id)}`;
    let icon = fadedIconCache.get(key);
    if (!icon) {
      icon = createDotIcon({
        fillColor: '#ffffff',
        fillOpacity: 0,
        visibleDiameter: isSelected ? 10 : 8,
        strokeColor: ringColor,
        strokeWidth: isSelected ? 2 : 1.5,
        stationId: station.id,
        ariaLabel: station.name || undefined,
      });
      fadedIconCache.set(key, icon);
    }
    return icon;
  };

  const renderFadedDot = ({ station }: { station: any }) => {
    const isSelected = selectedStation?.id === station.id;
    return (
      <Marker
        key={station.id}
        position={[station.latitude, station.longitude]}
        icon={getFadedIcon(station, isSelected)}
        bubblingMouseEvents={true}
        interactive={true}
      />
    );
  };

  const getFreshIcon = (station: any, isSelected: boolean, isFresh: boolean, isCheapest: boolean): L.DivIcon => {
    const brandColor = getBrandColor(getBrand(station.name));
    const key = `${brandColor}|${isSelected ? 1 : 0}|${isFresh ? 1 : 0}|${isCheapest ? 1 : 0}|${String(station.id)}`;
    let icon = freshIconCache.get(key);
    if (!icon) {
      let visibleDiameter = 12;
      let fillColor = brandColor;
      let fillOpacity = isFresh ? 0.9 : 0.55;
      let strokeColor: string | undefined;
      let strokeWidth = 0;

      if (isCheapest) {
        fillColor = '#facc15';
        visibleDiameter = 22;
        fillOpacity = 1;
        strokeColor = isLight ? '#333' : '#ffffff';
        strokeWidth = 2;
      }

      if (isSelected && !isCheapest) {
        strokeColor = isLight ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.8)';
        strokeWidth = 3;
      }

      icon = createDotIcon({ fillColor, fillOpacity, visibleDiameter, strokeColor, strokeWidth, stationId: station.id, ariaLabel: station.name || undefined });
      freshIconCache.set(key, icon);
    }
    return icon;
  };

  const fadedClusterMarkers = useMemo<ClusterMarkerSpec[]>(
    () => fadedDots.map(d => ({
      id: String(d.station.id),
      lat: d.station.latitude,
      lng: d.station.longitude,
      icon: getFadedIcon(d.station, selectedStation?.id === d.station.id),
    })),
    // getFadedIcon is recreated each render but only reads dotStyle/mapStyle, which are tracked here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fadedDots, selectedStation?.id, dotStyle, mapStyle]
  );

  const freshClusterMarkers = useMemo<ClusterMarkerSpec[]>(
    () => freshDots.map(d => ({
      id: String(d.station.id),
      lat: d.station.latitude,
      lng: d.station.longitude,
      icon: getFreshIcon(d.station, selectedStation?.id === d.station.id, d.isFresh, d.isCheapest),
    })),
    // getFreshIcon is recreated each render but only reads dotStyle/mapStyle, which are tracked here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [freshDots, selectedStation?.id, dotStyle, mapStyle]
  );

  // Discovery-mode icons: contributed = full brand color (reuse getFreshIcon
  // with isFresh=true so the dot is vibrant even without a recent price);
  // uncontributed = faded grey (reuse getFadedIcon). LV stations always route
  // through the faded path since they're excluded from the game per plan §4.
  const getDiscoveryIcon = (station: any, isContributed: boolean, isSelected: boolean): L.DivIcon => {
    if (isContributed) {
      const brandColor = getBrandColor(getBrand(station.name));
      const key = `d|${brandColor}|${isSelected ? 1 : 0}|${String(station.id)}`;
      let icon = discoveryFreshCache.get(key);
      if (!icon) {
        const strokeColor = isSelected
          ? (isLight ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.8)')
          : undefined;
        icon = createDotIcon({
          fillColor: brandColor,
          fillOpacity: 0.95,
          visibleDiameter: 14,
          strokeColor,
          strokeWidth: isSelected ? 3 : 0,
          stationId: station.id,
          ariaLabel: station.name || undefined,
        });
        discoveryFreshCache.set(key, icon);
      }
      return icon;
    }
    // Uncontributed stations render as hollow rings so they read as "to-do"
    // and stay visually distinct from gray-branded (Hepa) dots on the normal
    // view. Stroke color is theme-adaptive: white on dark tiles, near-black
    // on light tiles, so the ring contrasts with either basemap.
    const ringColor = isLight ? '#0f172a' : '#ffffff';
    const key = `d|ring|${ringColor}|${isSelected ? 1 : 0}|${String(station.id)}`;
    let icon = discoveryFadedCache.get(key);
    if (!icon) {
      icon = createDotIcon({
        fillColor: '#ffffff',
        fillOpacity: 0,
        visibleDiameter: isSelected ? 10 : 8,
        strokeColor: ringColor,
        strokeWidth: isSelected ? 2 : 1.5,
        stationId: station.id,
        ariaLabel: station.name || undefined,
      });
      discoveryFadedCache.set(key, icon);
    }
    return icon;
  };

  const discoveryClusterMarkers = useMemo<ClusterMarkerSpec[]>(
    () => discoveryDots.map(d => ({
      id: String(d.station.id),
      lat: d.station.latitude,
      lng: d.station.longitude,
      icon: getDiscoveryIcon(d.station, d.isContributed, selectedStation?.id === d.station.id),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [discoveryDots, selectedStation?.id, dotStyle, mapStyle, contributedSet]
  );

  // Stable signal for MCG to refresh cluster icon DOM when the set changes.
  const discoveryRefreshKey = useMemo(
    () => `${showDiscoveryMap ? 'on' : 'off'}|${contributedSet.size}`,
    [showDiscoveryMap, contributedSet]
  );

  const renderFreshDot = ({ station, isFresh, isCheapest }: { station: any; isFresh: boolean; isCheapest: boolean }) => {
    const isSelected = selectedStation?.id === station.id;
    return (
      <Marker
        key={station.id}
        position={[station.latitude, station.longitude]}
        icon={getFreshIcon(station, isSelected, isFresh, isCheapest)}
        bubblingMouseEvents={true}
        interactive={true}
      />
    );
  };

  return (
    <div style={{ height: 'calc(var(--app-height, 100dvh) + env(safe-area-inset-bottom))', width: '100vw', position: 'absolute', top: 0, left: 0, zIndex: 0 }}>
      <MapContainer
        center={homeCenter}
        zoom={homeZoom}
        style={{ height: '100%', width: '100%' }}
        zoomControl={false}
      >
        <CountryHomeFlyTo country={activeCountry} center={homeCenter} zoom={homeZoom} />
        <TileLayer
          key={mapStyle}
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url={tileUrl}
        />
        <LocationTracker followMode={followMode} position={userLocation} setPosition={setUserLocation} />
        <StationPanController station={selectedStation} hasPriceLabels={!!focusedFuelType} />
        <ViewportBoundsTracker onChange={(b, z, m) => {
          setViewportBounds(b); setZoomLevel(z); setMapInstance(m);
          rememberMapCentre(m.getCenter().lat, m.getCenter().lng);
        }} />

        {routePolyline && routePolyline.length > 1 && (
          <Polyline positions={routePolyline} pathOptions={{ color: '#22c55e', weight: 4, opacity: 0.75 }} />
        )}

        {/* Discovery mode replaces Layers 1+2 with a single split:
            contributed dots (full brand color) + uncontributed dots (grey).
            Pills (Layer 3) still render on top as usual.
            All marker layers gate on markersReady so the LCP tile paints
            before Leaflet inserts several hundred divIcons. */}
        {markersReady && (showDiscoveryMap ? (
          showClusters ? (
            <ClusterLayer
              markers={discoveryClusterMarkers}
              iconCreateFunction={createDiscoveryClusterIcon}
              refreshKey={discoveryRefreshKey}
              cullOffscreen={cullOffscreen}
            />
          ) : (
            <>{inDom(discoveryDots).map(d => (
              <Marker
                key={d.station.id}
                position={[d.station.latitude, d.station.longitude]}
                icon={getDiscoveryIcon(d.station, d.isContributed, selectedStation?.id === d.station.id)}
                bubblingMouseEvents={true}
                interactive={true}
              />
            ))}</>
          )
        ) : (
          <>
            {/* Layer 1: Faded dots (no data / expired) */}
            {showClusters ? (
              <ClusterLayer markers={fadedClusterMarkers} iconCreateFunction={createClusterIcon} cullOffscreen={cullOffscreen} />
            ) : (
              <>{inDom(fadedDots).map(renderFadedDot)}</>
            )}

            {/* Layer 2: Fresh/active dots — vibrant */}
            {showClusters ? (
              <ClusterLayer markers={freshClusterMarkers} iconCreateFunction={createClusterIcon} cullOffscreen={cullOffscreen} />
            ) : (
              <>{inDom(freshDots).map(renderFreshDot)}</>
            )}
          </>
        ))}

        {/* Region outlines — drawn beneath markers via overlayPane */}
        {showDiscoveryMap && (
          <>
            <DiscoveryParishLayer
              geo={parishGeo}
              focusedMaakondId={focusedMaakondId}
              zoom={zoomLevel}
              isLight={isLight}
              completedParishIds={completedParishIds}
              emptyParishIds={emptyParishIds}
            />
            <DiscoveryRegionsLayer
              geo={maakondGeo}
              focusedMaakondId={focusedMaakondId}
              isLight={isLight}
            />
            <RegionLabelsLayer
              geo={parishGeo}
              isLight={isLight}
              fontSize={11}
              fontWeight={500}
              widthRatio={0.75}
              heightRatio={0.55}
              featureVisible={parishLabelVisible}
              progressByFeatureId={parishProgress}
            />
            <RegionLabelsLayer
              geo={maakondGeo}
              isLight={isLight}
              fontSize={13}
              fontWeight={700}
              widthRatio={0.6}
              heightRatio={0.4}
            />
          </>
        )}

        {/* Layer 3: Price pills — always on top, never clustered.
            Hidden in discovery mode: the point of Avastuskaart is the
            footprint, and price pills would drown out the dot split.
            Also gated on markersReady (see double-rAF comment above). */}
        {markersReady && !showDiscoveryMap && visiblePillStations.map(({ station, rows }) => {
          const isSelected = selectedStation?.id === station.id;
          const showFuelLabel = !focusedFuelType;
          const rowsHash = rows.map(r => `${r.fuelType},${r.price},${r.grossPrice},${r.isFresh ? 1 : 0},${r.isCheapest ? 1 : 0},${r.discounted ? 1 : 0},${r.ageLabel}`).join(';');
          const pillHash = `${isSelected ? 1 : 0}|${showFuelLabel ? 1 : 0}|${rowsHash}`;
          const pillKey = String(station.id);
          let entry = pillIconCacheRef.current.get(pillKey);
          if (!entry || entry.hash !== pillHash) {
            entry = { hash: pillHash, icon: createPriceIcon(rows, isSelected, isLight, getBrand(station.name), showFuelLabel, station.id, currencyForCountry(station.country)) };
            pillIconCacheRef.current.set(pillKey, entry);
          }
          const icon = entry.icon;

          return (
            <Marker
              key={station.id}
              position={[station.latitude, station.longitude]}
              icon={icon}
              zIndexOffset={1000}
              bubblingMouseEvents={true}
              interactive={true}
            />
          );
        })}

        <MapClickDelegate
          stationsByIdRef={stationsByIdRef}
          onSelectRef={onStationSelectRef}
          selectedRef={selectedStationRef}
        />

        <LocationFollower userLocation={userLocation} followMode={followMode} setFollowMode={setFollowMode} />
        <RecenterButton userLocation={userLocation} followMode={followMode} setFollowMode={setFollowMode} />
        <ZoomControls />
      </MapContainer>
    </div>
  );
}

function LocationFollower({
  userLocation,
  followMode,
  setFollowMode,
}: {
  userLocation: [number, number] | null;
  followMode: 'off' | 'located' | 'locked';
  setFollowMode: (m: 'off' | 'located' | 'locked') => void;
}) {
  const map = useMap();
  const programmaticRef = useRef(false);

  useEffect(() => {
    if (followMode !== 'locked' || !userLocation) return;
    programmaticRef.current = true;
    map.setView(userLocation, map.getZoom(), { animate: true });
    setTimeout(() => { programmaticRef.current = false; }, 400);
  }, [userLocation, followMode, map]);

  useEffect(() => {
    const onDrag = () => {
      if (programmaticRef.current) return;
      if (followMode === 'locked') setFollowMode('located');
    };
    map.on('dragstart', onDrag);
    return () => { map.off('dragstart', onDrag); };
  }, [map, followMode, setFollowMode]);

  return null;
}

function RecenterButton({
  userLocation,
  followMode,
  setFollowMode,
}: {
  userLocation: [number, number] | null;
  followMode: 'off' | 'located' | 'locked';
  setFollowMode: (m: 'off' | 'located' | 'locked') => void;
}) {
  const map = useMap();
  const { t } = useTranslation();
  const color = followMode === 'locked' ? '#22c55e'
    : followMode === 'located' ? 'var(--color-primary)'
    : 'var(--color-text-muted)';
  return (
    <button
      className="glass-fab flex-center"
      title={followMode === 'locked' ? t('map.gps.lockedTip') : followMode === 'located' ? t('map.gps.tapToLock') : t('map.gps.findLocation')}
      style={{
        position: 'absolute',
        bottom: 'calc(30px + env(safe-area-inset-bottom))',
        right: '20px',
        width: '50px',
        height: '50px',
        borderRadius: '25px',
        zIndex: 1000,
        ...(followMode === 'locked' ? { border: '1px solid #22c55e' } : {}),
        cursor: 'pointer',
        color,
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (followMode === 'off') {
          if (userLocation) {
            map.setView(userLocation, 14, { animate: false });
            setFollowMode('located');
          } else {
            getCurrentPositionAsync()
              .then((pos) => {
                map.setView([pos.coords.latitude, pos.coords.longitude], 14, { animate: false });
                setFollowMode('located');
              })
              .catch(() => alert('Palun oota, GPS signaal alles laeb.'));
          }
        } else if (followMode === 'located') {
          setFollowMode('locked');
        } else {
          setFollowMode('off');
        }
      }}
    >
      <LocateFixed size={24} />
      {followMode === 'locked' && (
        <span style={{
          position: 'absolute', top: 4, right: 4,
          background: '#22c55e', borderRadius: '50%',
          width: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'white',
        }}>
          <Lock size={9} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

// Zoom +/− buttons on the bottom-left, mirroring the GPS locator on the
// right. Pinch-to-zoom works on mobile but there's no one-finger zoom-out
// gesture in Leaflet — these give users a button path when pinch is
// awkward (one hand, gloves, phone mounted on a dashboard).
function ZoomControls() {
  const map = useMap();
  const { t } = useTranslation();
  const baseStyle = {
    position: 'absolute' as const,
    left: '20px',
    width: '50px', height: '50px', borderRadius: '25px',
    zIndex: 1000, cursor: 'pointer',
    color: 'var(--color-text)',
    background: 'var(--color-surface-alpha-06)',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    border: '1px solid var(--color-surface-alpha-12)',
  };
  return (
    <>
      <button
        className="flex-center"
        title={t('map.zoom.in')}
        onClick={(e) => { e.stopPropagation(); map.zoomIn(); }}
        style={{ ...baseStyle, bottom: 'calc(140px + env(safe-area-inset-bottom))' }}
      >
        <Plus size={22} />
      </button>
      <button
        className="flex-center"
        title={t('map.zoom.out')}
        onClick={(e) => { e.stopPropagation(); map.zoomOut(); }}
        style={{ ...baseStyle, bottom: 'calc(80px + env(safe-area-inset-bottom))' }}
      >
        <Minus size={22} />
      </button>
    </>
  );
}
