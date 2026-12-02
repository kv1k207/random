import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  YandexMapView,
  Marker,
  Polyline,
  type YandexMapViewRef,
  type Point,
} from 'expo-yandex-mapkit';

import {
  type AdventureMapProps,
  type AdventureTarget,
  type FriendMapPoint,
  type MapPoint,
  type VisitedMapPoint,
} from '@/components/adventure-map.props';
import { ThemedView } from '@/components/themed-view';
import { haversineMeters } from '@/utils/geo';

const DEFAULT_CENTER: Point = { latitude: 55.7558, longitude: 37.6173 };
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

function dotView(color: string, size: number) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        borderWidth: 2.5,
        borderColor: '#ffffff',
      }}
    />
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
  const mapRef = useRef<YandexMapViewRef>(null);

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

  const stableTargets = useMemo(
    () => JSON.parse(targetsKey) as AdventureTarget[],
    [targetsKey],
  );
  const stableRoute = useMemo(
    () => JSON.parse(routeKey) as MapPoint[],
    [routeKey],
  );
  const stableVisited = useMemo(
    () => JSON.parse(visitedKey) as VisitedMapPoint[],
    [visitedKey],
  );
  const stableFriends = useMemo(
    () => JSON.parse(friendsKey) as FriendMapPoint[],
    [friendsKey],
  );

  const [initialCamera] = useState<CameraPosition>(() => cameraFor(user, targets));

  const fitTargets = useCallback((key: string) => {
    if (!mapReadyRef.current) return;
    appliedTargetsKeyRef.current = key;
    const points = targetsRef.current;
    if (points.length === 0) return;
    programmaticMoveUntilRef.current = Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
    const yandexPoints: Point[] = points.map((p) => ({
      latitude: p.lat,
      longitude: p.lng,
    }));
    void mapRef.current?.fitMarkers(yandexPoints, {
      edgePadding: VIEW_PADDING,
    });
  }, []);

  const syncCamera = useCallback(
    (force = false) => {
      if (!mapReadyRef.current || (!force && userPannedRef.current)) return;

      const current = userRef.current;
      const points = targetsRef.current;
      const targetsChanged = appliedTargetsKeyRef.current !== targetsKey;

      if (!current) {
        if (targetsChanged) fitTargets(targetsKey);
        return;
      }

      const last = lastCenterRef.current;
      const moved =
        !last || haversineMeters(last, current) >= FOLLOW_MOVE_METERS;
      if (!force && !moved && !targetsChanged) return;

      programmaticMoveUntilRef.current =
        Date.now() + PROGRAMMATIC_MOVE_GRACE_MS;
      lastCenterRef.current = { lat: current.lat, lng: current.lng };
      appliedTargetsKeyRef.current = targetsKey;

      const farthestMeters = points.reduce(
        (max, point) => Math.max(max, haversineMeters(current, point)),
        0,
      );

      if (points.length > 0 && farthestMeters <= NEARBY_TARGETS_METERS) {
        const allPoints: Point[] = [
          ...points.map((p) => ({ latitude: p.lat, longitude: p.lng })),
          { latitude: current.lat, longitude: current.lng },
        ];
        void mapRef.current?.fitMarkers(allPoints, {
          edgePadding: VIEW_PADDING,
        });
        return;
      }

      void mapRef.current?.setCenter(
        { latitude: current.lat, longitude: current.lng, zoom: USER_ZOOM },
        { durationSeconds: 0.8, animation: 'smooth' },
      );
    },
    [fitTargets, targetsKey],
  );

  const handleMapReady = useCallback(() => {
    mapReadyRef.current = true;
    syncCamera();
  }, [syncCamera]);

  const handleCameraPositionChanged = useCallback(
    ({ nativeEvent }: { nativeEvent: { reason?: string; finished?: boolean } }) => {
      if (
        Date.now() < programmaticMoveUntilRef.current ||
        nativeEvent.reason === 'application'
      ) {
        return;
      }
      userPannedRef.current = true;
    },
    [],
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
      <YandexMapView
        ref={mapRef}
        style={styles.map}
        cameraPosition={initialCamera}
        onMapReady={handleMapReady}
        onCameraPositionChanged={handleCameraPositionChanged}
        scrollGesturesEnabled
        zoomGesturesEnabled
        tiltGesturesEnabled={false}
        rotateGesturesEnabled={false}
      >
        {stableRoute.length >= 2 && (
          <Polyline
            points={stableRoute.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
            strokeColor={accent}
            strokeWidth={4}
          />
        )}

        {stableTargets.map((target) => (
          <Marker
            key={target.id}
            point={{ latitude: target.lat, longitude: target.lng }}
            anchor={{ x: 0.5, y: 0.4 }}
            zIndex={20}
          >
            <View style={styles.targetWrapper}>
              {dotView(accent, 16)}
              <Text style={styles.targetLabel}>{target.label ?? 'Цель'}</Text>
            </View>
          </Marker>
        ))}

        {stableVisited.map((place) => (
          <Marker
            key={place.id}
            point={{ latitude: place.lat, longitude: place.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={15}
          >
            {dotView(VISITED_DOT_COLOR, 14)}
          </Marker>
        ))}

        {stableFriends.map((friend) => (
          <Marker
            key={friend.id}
            point={{ latitude: friend.lat, longitude: friend.lng }}
            anchor={{ x: 0.5, y: 0.3 }}
            zIndex={30}
          >
            <View style={styles.friendWrapper}>
              <View style={styles.friendDot}>{friend.emoji ?? '🙂'}</View>
              <Text style={styles.friendLabel}>{friend.name ?? 'Друг'}</Text>
            </View>
          </Marker>
        ))}

        {user && (
          <Marker
            key="user-position"
            point={{ latitude: user.lat, longitude: user.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={40}
          >
            {dotView(USER_DOT_COLOR, 18)}
          </Marker>
        )}
      </YandexMapView>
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
  targetWrapper: {
    alignItems: 'center',
  },
  targetLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#1f2430',
    textAlign: 'center',
    backgroundColor: 'rgba(255,255,255,.92)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: TARGET_LABEL_WIDTH,
  },
  friendWrapper: {
    alignItems: 'center',
  },
  friendDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#22B07D',
    borderWidth: 2.5,
    borderColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  friendLabel: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: '600',
    color: '#1f2430',
    textAlign: 'center',
    backgroundColor: 'rgba(255,255,255,.92)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: FRIEND_LABEL_WIDTH,
  },
});
