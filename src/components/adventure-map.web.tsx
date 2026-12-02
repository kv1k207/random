import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Polyline } from 'react-leaflet';
import {
  type DivIcon,
  type LeafletEvent,
  divIcon,
  type Map as LMap,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { StyleSheet } from 'react-native';

import {
  type AdventureMapProps,
  type AdventureTarget,
  type FriendMapPoint,
  type MapPoint,
  type VisitedMapPoint,
} from '@/components/adventure-map.props';
import { ThemedView } from '@/components/themed-view';
import { haversineMeters } from '@/utils/geo';

const DEFAULT_CENTER = { latitude: 55.7558, longitude: 37.6173 };
const DEFAULT_ZOOM = 12;
const USER_ZOOM = 15;
const USER_DOT_COLOR = '#2F6BFF';
const VISITED_DOT_COLOR = '#9A9CB0';
const TARGET_LABEL_WIDTH = 112;
const FRIEND_LABEL_WIDTH = 104;

const FOLLOW_MOVE_METERS = 50;
const NEARBY_TARGETS_METERS = 3500;
const PROGRAMMATIC_MOVE_GRACE_MS = 1800;

const VIEW_PADDING = [90, 50, 160, 50];

type CameraPosition = { latitude: number; longitude: number; zoom: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function zoomForSpan(span: number): number {
  return clamp(Math.log2(547 / Math.max(span, 0.0005)), 3, 18);
}

function boundsOf(points: MapPoint[]) {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return {
    southWest: { latitude: Math.min(...lats), longitude: Math.min(...lngs) },
    northEast: { latitude: Math.max(...lats), longitude: Math.max(...lngs) },
  };
}

function cameraFor(user: MapPoint | null, targets: MapPoint[]): CameraPosition {
  if (user) {
    return { latitude: user.lat, longitude: user.lng, zoom: USER_ZOOM };
  }
  if (targets.length === 0) {
    return { ...DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  }
  const { southWest, northEast } = boundsOf(targets);
  const span = Math.max(
    northEast.longitude - southWest.longitude,
    northEast.latitude - southWest.latitude,
  ) * 1.6;
  return {
    latitude: (southWest.latitude + northEast.latitude) / 2,
    longitude: (southWest.longitude + northEast.longitude) / 2,
    zoom: zoomForSpan(span),
  };
}

function dotIcon(color: string, size: number): DivIcon {
  return divIcon({
    className: 'rndm-map-dot',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:${size / 2}px;background:${color};border:2.5px solid #ffffff;box-sizing:border-box;"></div>`,
  });
}

function targetIcon(accent: string, label: string): DivIcon {
  const safe = String(label ?? 'Цель').replace(/"/g, '&quot;');
  return divIcon({
    className: 'rndm-map-target',
    iconSize: [TARGET_LABEL_WIDTH, 40],
    iconAnchor: [TARGET_LABEL_WIDTH / 2, 10],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center">
        <div style="width:16px;height:16px;border-radius:8px;background:${accent};border:2.5px solid #ffffff;box-sizing:border-box;"></div>
        <div style="font-size:11px;font-weight:600;color:#1f2430;background:rgba(255,255,255,.92);padding:6px 2px;border-radius:6px;max-width:${TARGET_LABEL_WIDTH}px;text-align:center;white-space:normal">${safe}</div>
      </div>
    `,
  });
}

function friendIcon(emoji: string, name: string): DivIcon {
  const safe = String(name ?? 'Друг').replace(/"/g, '&quot;');
  return divIcon({
    className: 'rndm-map-friend',
    iconSize: [FRIEND_LABEL_WIDTH, 46],
    iconAnchor: [FRIEND_LABEL_WIDTH / 2, 10],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center">
        <div style="width:30px;height:30px;border-radius:15px;background:#22B07D;border:2.5px solid #ffffff;display:flex;align-items:center;justify-content:center;font-size:16px;box-sizing:border-box">${emoji ?? '🙂'}</div>
        <div style="margin-top:3px;font-size:11px;font-weight:600;color:#1f2430;background:rgba(255,255,255,.92);padding:6px 2px;border-radius:6px;max-width:${FRIEND_LABEL_WIDTH}px;text-align:center;white-space:normal">${safe}</div>
      </div>
    `,
  });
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
  const mapRef = useRef<LMap | null>(null);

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

  const [initialCamera] = useState<CameraPosition>(() => cameraFor(user, targets));

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    mapReadyRef.current = true;
    const onMoveEnd = (_e: LeafletEvent) => {
      if (Date.now() < programmaticMoveUntilRef.current) return;
      userPannedRef.current = true;
    };
    map.on('moveend', onMoveEnd);
    return () => {
      map.off('moveend', onMoveEnd);
    };
  }, []);

  const fitBounds = useCallback(
    (points: [number, number][], key?: string) => {
      if (!mapReadyRef.current || !mapRef.current) return;
      if (key) appliedTargetsKeyRef.current = key;
      programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
      mapRef.current.fitBounds(points, {
        paddingTopLeft: [VIEW_PADDING[3], VIEW_PADDING[0]],
        paddingBottomRight: [VIEW_PADDING[1], VIEW_PADDING[2]],
      });
    },
    [],
  );

  const fitTargets = useCallback(() => {
    if (!mapReadyRef.current) return;
    const points = targetsRef.current;
    if (points.length === 0) return;
    const leafletPoints: [number, number][] = points.map((p) => [p.lat, p.lng] as [number, number]);
    fitBounds(leafletPoints, targetsKey);
  }, [fitBounds, targetsKey]);

  const syncCamera = useCallback(
    (force = false) => {
      if (!mapReadyRef.current || !mapRef.current || (!force && userPannedRef.current)) return;

      const current = userRef.current;
      const points = targetsRef.current;
      const targetsChanged = appliedTargetsKeyRef.current !== targetsKey;

      if (!current) {
        if (targetsChanged && points.length > 0) {
          fitTargets();
        }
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
        const allPoints: [number, number][] = [
          ...points.map((p) => [p.lat, p.lng] as [number, number]),
          [current.lat, current.lng] as [number, number],
        ];
        fitBounds(allPoints);
        return;
      }

      mapRef.current.setView([current.lat, current.lng], USER_ZOOM, {
        animate: true,
        duration: 0.8,
      });
    },
    [fitBounds, fitTargets, targetsKey],
  );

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

  return (
    <ThemedView style={styles.container}>
      <MapContainer
        ref={mapRef}
        whenReady={() => {
          mapReadyRef.current = true;
        }}
        style={styles.map}
        center={[initialCamera.latitude, initialCamera.longitude]}
        zoom={initialCamera.zoom}
        scrollWheelZoom={false}
        touchZoom
        doubleClickZoom
        boxZoom
        dragging
        zoomControl={false}
        attributionControl={false}
      >
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        />

        {stableRoute.length >= 2 && (
          <Polyline positions={stableRoute.map((p) => [p.lat, p.lng] as [number, number])} color={accent} weight={4} />
        )}

        {stableTargets.map((target) => (
          <Marker key={target.id} position={[target.lat, target.lng]} icon={targetIcon(accent, target.label ?? 'Цель')} />
        ))}

        {stableVisited.map((place) => (
          <Marker key={place.id} position={[place.lat, place.lng]} icon={dotIcon(VISITED_DOT_COLOR, 14)} />
        ))}

        {stableFriends.map((friend) => (
          <Marker key={friend.id} position={[friend.lat, friend.lng]} icon={friendIcon(friend.emoji ?? '🙂', friend.name ?? 'Друг')} />
        ))}

        {user && (
          <Marker key="user-position" position={[user.lat, user.lng]} icon={dotIcon(USER_DOT_COLOR, 18)} />
        )}
      </MapContainer>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
});
