import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';

import {
  type AdventureMapProps,
  type AdventureTarget,
  type FriendMapPoint,
  type MapPoint,
  type VisitedMapPoint,
} from '@/components/adventure-map.props';
import { ThemedView } from '@/components/themed-view';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haversineMeters } from '@/utils/geo';

const MAPGL_SCRIPT_URL = 'https://mapgl.2gis.com/api/js/v1';
const MAP_KEY = process.env.EXPO_PUBLIC_2GIS_MAPGL_KEY ?? '';

const DEFAULT_CENTER: [number, number] = [37.6173, 55.7558];
const DEFAULT_ZOOM = 12;
const USER_ZOOM = 15;
const USER_DOT_COLOR = '#2F6BFF';
const VISITED_DOT_COLOR = '#9A9CB0';
const TARGET_LABEL_WIDTH = 112;
const FRIEND_LABEL_WIDTH = 104;

const FOLLOW_MOVE_METERS = 50;
const NEARBY_TARGETS_METERS = 3500;
const PROGRAMMATIC_MOVE_GRACE_MS = 1800;

const VIEW_PADDING = { top: 90, bottom: 160, left: 50, right: 50 };

type Camera = { center: [number, number]; zoom: number };
type Bounds = { southWest: [number, number]; northEast: [number, number] };

type MapglMap = {
  fitBounds: (bounds: BoundsRaw, options?: MapglFitBoundsOptions) => void;
  setCenter: (center: number[], options?: MapglAnimationOptions) => void;
  setZoom: (zoom: number, options?: MapglAnimationOptions) => void;
  flyTo: (latlng: { lat: number; lng: number }, zoom?: number, options?: MapglZoomPanOptions) => void;
  on: (event: string, handler: (e: MapglEvent) => void) => void;
  off: (event: string, handler: (e: MapglEvent) => void) => void;
  destroy: () => void;
};

type BoundsRaw = { southWest: number[]; northEast: number[] };
type MapglFitBoundsOptions = {
  padding?: { top: number; right: number; bottom: number; left: number };
  animation?: MapglAnimationOptions;
  maxZoom?: number;
};
type MapglAnimationOptions = {
  animate?: boolean;
  duration?: number;
};
type MapglZoomPanOptions = {
  animate?: boolean;
  duration?: number;
};
type MapglEvent = { isUser?: boolean };

type MapglMarker = { destroy: () => void };
type MapglPolyline = { destroy: () => void };

type MapglGlobal = {
  Map: new (container: HTMLElement, options: any) => MapglMap;
  Marker: new (map: MapglMap, options: any) => MapglMarker;
  HtmlMarker: new (map: MapglMap, options: any) => MapglMarker;
  Polyline: new (map: MapglMap, options: any) => MapglPolyline;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function zoomForSpan(span: number): number {
  return clamp(Math.log2(547 / Math.max(span, 0.0005)), 3, 18);
}

function boundsOf(points: MapPoint[]): Bounds {
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  return {
    southWest: [Math.min(...lngs), Math.min(...lats)],
    northEast: [Math.max(...lngs), Math.max(...lats)],
  };
}

function cameraFor(user: MapPoint | null, targets: MapPoint[]): Camera {
  if (user) {
    return { center: [user.lng, user.lat], zoom: USER_ZOOM };
  }
  if (targets.length === 0) {
    return { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  }
  const { southWest, northEast } = boundsOf(targets);
  const span = Math.max(northEast[0] - southWest[0], northEast[1] - southWest[1]) * 1.6;
  return {
    center: [(southWest[0] + northEast[0]) / 2, (southWest[1] + northEast[1]) / 2],
    zoom: zoomForSpan(span),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function dotHtml(color: string, size: number): string {
  return (
    `<div style="width:${size}px;height:${size}px;` +
    'border-radius:50%;box-sizing:border-box;' +
    `background:${color};border:2.5px solid #ffffff;` +
    'box-shadow:0 1px 4px rgba(0,0,0,.45);"></div>'
  );
}

function targetHtml(color: string, label: string): string {
  return (
    `<div style="width:${TARGET_LABEL_WIDTH}px;display:flex;` +
    'flex-direction:column;align-items:center;">' +
    dotHtml(color, 16) +
    '<div style="margin-top:3px;max-width:' +
    `${TARGET_LABEL_WIDTH}px;box-sizing:border-box;` +
    'font-family:-apple-system,system-ui,sans-serif;font-size:11px;' +
    'font-weight:600;line-height:1.25;color:#1f2430;text-align:center;' +
    'background:rgba(255,255,255,.92);border-radius:6px;padding:2px 6px;' +
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
    `${escapeHtml(label)}</div></div>`
  );
}

function friendHtml(emoji: string, name: string): string {
  return (
    `<div style="width:${FRIEND_LABEL_WIDTH}px;display:flex;` +
    'flex-direction:column;align-items:center;">' +
    `<div style="width:30px;height:30px;border-radius:50%;` +
    'box-sizing:border-box;background:#22B07D;border:2.5px solid #ffffff;' +
    'box-shadow:0 1px 4px rgba(0,0,0,.45);display:flex;align-items:center;' +
    'justify-content:center;font-size:16px;line-height:1;">' +
    `${escapeHtml(emoji)}</div>` +
    '<div style="margin-top:3px;max-width:' +
    `${FRIEND_LABEL_WIDTH}px;box-sizing:border-box;` +
    'font-family:-apple-system,system-ui,sans-serif;font-size:11px;' +
    'font-weight:600;line-height:1.25;color:#1f2430;text-align:center;' +
    'background:rgba(255,255,255,.92);border-radius:6px;padding:2px 6px;' +
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
    `${escapeHtml(name)}</div></div>`
  );
}

export function AdventureMap({
  targets,
  route,
  visited,
  friends,
  user,
  accent,
  recenterSignal,
}: AdventureMapProps) {
  const scheme = useColorScheme();
  const mapContainerRef = useRef<HTMLElement | null>(null);
  const mapRef = useRef<MapglMap | null>(null);
  const markersRef = useRef<MapglMarker[]>([]);
  const polylineRef = useRef<MapglPolyline | null>(null);

  const [scriptLoaded, setScriptLoaded] = useState(false);
  const [mapError, setMapError] = useState(false);

  const mapglRef = useRef<MapglGlobal | null>(null);
  const isMountedRef = useRef(false);

  const mapReadyRef = useRef(false);
  const userPannedRef = useRef(false);
  const lastCenterRef = useRef<MapPoint | null>(null);
  const appliedTargetsKeyRef = useRef<string | null>(null);
  const programmaticMoveUntilRef = useRef(0);
  const userRef = useRef(user);
  const targetsRef = useRef(targets);

  const targetsKey = JSON.stringify(targets);
  const routeKey = JSON.stringify(route);
  const visitedKey = JSON.stringify(visited);
  const friendsKey = JSON.stringify(friends ?? []);

  const stableTargets = useMemo(() => JSON.parse(targetsKey) as AdventureTarget[], [targetsKey]);
  const stableRoute = useMemo(() => JSON.parse(routeKey) as MapPoint[], [routeKey]);
  const stableVisited = useMemo(() => JSON.parse(visitedKey) as VisitedMapPoint[], [visitedKey]);
  const stableFriends = useMemo(() => JSON.parse(friendsKey) as FriendMapPoint[], [friendsKey]);

  const [initialCamera] = useState<Camera>(() => cameraFor(user, targets));

  useEffect(() => {
    const script = document.createElement('script');
    script.src = MAPGL_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      setScriptLoaded(true);
      mapglRef.current = (window as any).mapgl ?? null;
    };
    script.onerror = () => {
      setMapError(true);
    };
    document.head.appendChild(script);
    return () => {
      // keep the script cached for the page lifetime
    };
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
  }, []);

  const fitBounds = useCallback(
    (bounds: Bounds, options?: MapglFitBoundsOptions) => {
      if (!mapReadyRef.current || !mapRef.current) return;
      programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
      mapRef.current.fitBounds(
        { southWest: bounds.southWest as number[], northEast: bounds.northEast as number[] },
        {
          padding: VIEW_PADDING,
          animation: { duration: 600 },
          ...options,
        },
      );
    },
    [],
  );

  const fitTargets = useCallback(() => {
    if (!mapReadyRef.current) return;
    appliedTargetsKeyRef.current = targetsKey;
    const points = targetsRef.current;
    if (points.length === 0) return;
    programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
    fitBounds(boundsOf(points));
  }, [fitBounds, targetsKey]);

  const syncCamera = useCallback(
    (force = false) => {
      if (!mapReadyRef.current || !mapRef.current || (!force && userPannedRef.current)) return;

      const current = userRef.current;
      const points = targetsRef.current;
      const targetsChanged = appliedTargetsKeyRef.current !== targetsKey;

      if (!current) {
        if (targetsChanged) fitTargets();
        return;
      }

      const last = lastCenterRef.current;
      const moved = !last || haversineMeters(last, current) >= FOLLOW_MOVE_METERS;
      if (!force && !moved && !targetsChanged) return;

      programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
      lastCenterRef.current = { lat: current.lat, lng: current.lng };
      appliedTargetsKeyRef.current = targetsKey;

      const farthestMeters = points.reduce(
        (max, point) => Math.max(max, haversineMeters(current, point)),
        0,
      );

      if (points.length > 0 && farthestMeters <= NEARBY_TARGETS_METERS) {
        fitBounds(boundsOf([...points, current]), { maxZoom: USER_ZOOM, animation: { duration: 700 } });
        return;
      }

      mapRef.current.flyTo({ lat: current.lat, lng: current.lng }, USER_ZOOM, {
        animate: true,
        duration: 800,
      });
    },
    [fitBounds, fitTargets, targetsKey],
  );

  useEffect(() => {
    if (!isMountedRef.current || !MAP_KEY || !scriptLoaded || !mapglRef.current) return;
    const node = mapContainerRef.current;
    if (!node || mapRef.current) return;

    const mapgl = mapglRef.current;
    const style = (scheme === 'dark' ? 'dark' : 'light') as 'dark' | 'light';
    const map = new mapgl.Map(node, {
      key: MAP_KEY,
      center: initialCamera.center,
      zoom: initialCamera.zoom,
      lang: 'ru',
      style,
      zoomControl: false,
      trafficControl: false,
      copyright: 'bottomRight',
    });
    mapRef.current = map;
    mapReadyRef.current = true;

    const onMoveEnd = (e: MapglEvent) => {
      if (Date.now() < programmaticMoveUntilRef.current) return;
      if (e?.isUser === false) return;
      userPannedRef.current = true;
    };
    map.on('moveend', onMoveEnd);

    syncCamera();

    return () => {
      map.off('moveend', onMoveEnd);
      map.destroy();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, [scriptLoaded, scheme, initialCamera, syncCamera]);

  useEffect(() => {
    userRef.current = user;
    syncCamera();
  }, [user, syncCamera]);

  useEffect(() => {
    targetsRef.current = targets;
    syncCamera();
  }, [targets, targetsKey, syncCamera]);

  useEffect(() => {
    if (!recenterSignal) return;
    userPannedRef.current = false;
    syncCamera(true);
  }, [recenterSignal, syncCamera]);

  useEffect(() => {
    if (!mapReadyRef.current || !mapRef.current || !mapglRef.current) return;

    markersRef.current.forEach((m) => m.destroy());
    markersRef.current = [];
    if (polylineRef.current) {
      polylineRef.current.destroy();
      polylineRef.current = null;
    }

    const mapgl = mapglRef.current;
    const map = mapRef.current;

    if (stableRoute.length >= 2) {
      polylineRef.current = new mapgl.Polyline(map, {
        coordinates: stableRoute.map((p) => [p.lng, p.lat]),
        color: accent,
        width: 4,
        interactive: false,
      });
    }

    stableTargets.forEach((target) => {
      markersRef.current.push(
        new mapgl.HtmlMarker(map, {
          coordinates: [target.lng, target.lat],
          html: targetHtml(accent, target.label ?? 'Цель'),
          anchor: [TARGET_LABEL_WIDTH / 2, 8],
          zIndex: 20,
          preventMapInteractions: false,
          labeling: { type: 'none' },
        }),
      );
    });

    stableVisited.forEach((place) => {
      markersRef.current.push(
        new mapgl.HtmlMarker(map, {
          coordinates: [place.lng, place.lat],
          html: dotHtml(VISITED_DOT_COLOR, 14),
          anchor: [7, 7],
          zIndex: 15,
          preventMapInteractions: false,
          labeling: { type: 'none' },
        }),
      );
    });

    stableFriends.forEach((friend) => {
      markersRef.current.push(
        new mapgl.HtmlMarker(map, {
          coordinates: [friend.lng, friend.lat],
          html: friendHtml(friend.emoji ?? '🙂', friend.name ?? 'Друг'),
          anchor: [FRIEND_LABEL_WIDTH / 2, 15],
          zIndex: 30,
          preventMapInteractions: false,
          labeling: { type: 'none' },
        }),
      );
    });

    if (user) {
      markersRef.current.push(
        new mapgl.HtmlMarker(map, {
          coordinates: [user.lng, user.lat],
          html: dotHtml(USER_DOT_COLOR, 18),
          anchor: [9, 9],
          zIndex: 40,
          preventMapInteractions: false,
          labeling: { type: 'none' },
        }),
      );
    }
  }, [stableRoute, stableTargets, stableVisited, stableFriends, user, accent]);

  if (!MAP_KEY) {
    return (
      <ThemedView style={styles.fallback}>
        <ThemedText type="smallBold">Карта 2ГИС не настроена</ThemedText>
        <ThemedText type="small" themeColor="textSecondary" style={styles.hint}>
          Добавь EXPO_PUBLIC_2GIS_MAPGL_KEY в .env (ключ выдаётся на
          dev.2gis.com) и перезапусти сервер через npx expo start -c.
        </ThemedText>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <View ref={el => { mapContainerRef.current = el as unknown as HTMLElement | null; }} style={styles.map} />
      {mapError && (
        <ThemedView type="backgroundElement" style={styles.errorCard}>
          <ThemedText type="small" themeColor="danger">
            Не удалось загрузить карту 2ГИС — проверь подключение к интернету.
          </ThemedText>
        </ThemedView>
      )}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
    gap: Spacing.two,
  },
  hint: {
    textAlign: 'center',
    maxWidth: 320,
  },
  errorCard: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.one,
  },
});
