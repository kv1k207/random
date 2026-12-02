import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AdventureMap } from '@/components/adventure-map';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLocation } from '@/hooks/use-location';
import { fetchFriendsLocations, pushMyLocation, type FriendLocation } from '@/supabase/locations';
import { useApp } from '@/store/AppContext';
import { genId } from '@/utils/random';

/** Как часто обновляем свою точку и подтягиваем точки друзей. */
const FRIENDS_REFRESH_MS = 30_000;

/** Минимальный интервал отправки своей точки на сервер. */
const PUSH_INTERVAL_MS = 30_000;
/** Порог «большого перемещения» (~100 м в градусах): при нём отправляем точку раньше интервала. */
const PUSH_MIN_DEG = 0.001;

export default function MapScreen() {
  const theme = useTheme();
  const { adventures, visitedPlaces, addVisitedPlace, profile, isBackendConfigured } = useApp();
  const { state, error, current, start } = useLocation();

  const [saving, setSaving] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [friends, setFriends] = useState<FriendLocation[]>([]);

  const lastPushRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastPushedAtRef = useRef(0);

  const shareLocation = Boolean(profile?.shareLocation);

  useEffect(() => {
    void start();
  }, [start]);

  // Свою точку отправляем только когда пользователь включил показ друзьям.
  // Троттлим: не чаще раза в PUSH_INTERVAL_MS и только если сместился на PUSH_MIN_METERS.
  useEffect(() => {
    if (!shareLocation || !current) return;

    const now = Date.now();
    const last = lastPushRef.current;
    const movedEnough =
      !last ||
      Math.abs(last.lat - current.lat) + Math.abs(last.lng - current.lng) >= PUSH_MIN_DEG;
    if (!movedEnough && now - lastPushedAtRef.current < PUSH_INTERVAL_MS) return;

    lastPushedAtRef.current = now;
    lastPushRef.current = current;
    void pushMyLocation(current);
  }, [shareLocation, current]);

  // Периодически подтягиваем позиции друзей, пока показ включён.
  useEffect(() => {
    if (!shareLocation || !isBackendConfigured) return;

    let cancelled = false;
    const load = async () => {
      const list = await fetchFriendsLocations();
      if (!cancelled && list) setFriends(list);
    };

    void load();
    const timer = setInterval(() => void load(), FRIENDS_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [shareLocation, isBackendConfigured]);

  // При выключении настройки точки друзей прячем — состояние выводим, а не сбрасываем.
  const visibleFriends = shareLocation ? friends : [];

  const adventure = adventures.find((item) => item.status === 'active') ?? adventures[0];
  const targets =
    adventure?.tasks
      .filter((task) => Boolean(task.location))
      .map((task) => ({
        id: task.id,
        lat: task.location!.lat,
        lng: task.location!.lng,
        label: task.title,
      })) ?? [];
  const targetPoints = targets.map(({ lat, lng }) => ({ lat, lng }));
  // Маршрут строится от текущего положения пользователя к целям приключения.
  const route = current ? [current, ...targetPoints] : targetPoints;

  const markHere = async () => {
    if (!current || saving) return;
    setSaving(true);
    await addVisitedPlace({
      id: genId('place_'),
      lat: current.lat,
      lng: current.lng,
      name: 'Я был(а) здесь',
      visitedAt: new Date().toISOString(),
      adventureId: adventure?.id,
    });
    setSaving(false);
  };

  const locating = state === 'locating';

  return (
    <ThemedView style={styles.container}>
      <AdventureMap
        targets={targets}
        route={route}
        visited={visitedPlaces}
        friends={visibleFriends.map(({ id, lat, lng, name, emoji }) => ({ id, lat, lng, name, emoji }))}
        user={current}
        accent={theme.accent}
        recenterSignal={recenterSignal}
      />

      <SafeAreaView
        pointerEvents="box-none"
        edges={['bottom']}
        style={styles.overlay}>
        <View style={styles.locateRow}>
          <Pressable
            onPress={() => setRecenterSignal((value) => value + 1)}
            disabled={!current}
            accessibilityRole="button"
            accessibilityLabel="Показать моё местоположение"
            style={({ pressed }) => [
              styles.locateButton,
              { backgroundColor: theme.accent },
              !current && styles.disabled,
              pressed && styles.pressed,
            ]}>
            <ThemedText style={styles.locateLabel}>🧭</ThemedText>
          </Pressable>
        </View>

        <View style={styles.explanation}>
          {state === 'denied' ? (
            <ThemedView type="backgroundElement" style={styles.infoCard}>
              <ThemedText type="smallBold">Геопозиция выключена</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Разреши доступ к местоположению, чтобы отмечать места и мерить дистанцию.
              </ThemedText>
            </ThemedView>
          ) : (
            <ThemedView type="backgroundElement" style={styles.infoCard}>
              <ThemedText type="smallBold">
                {adventure ? `Цели: ${targets.length}` : 'Нет активного приключения'}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Посещено мест: {visitedPlaces.length}
                {locating && !current ? ' · ждём твою позицию…' : ''}
              </ThemedText>
              {shareLocation && visibleFriends.length > 0 && (
                <ThemedText type="small" style={{ color: theme.success }}>
                  Друзей на карте: {visibleFriends.length}
                </ThemedText>
              )}
              {!adventure && visitedPlaces.length === 0 && (
                <ThemedText type="small" themeColor="textSecondary">
                  Нажми «Сгенерировать!» на главной — на карте появятся цели маршрута.
                </ThemedText>
              )}
              {!shareLocation && (
                <ThemedText type="small" themeColor="textSecondary">
                  Хочешь видеть друзей на карте? Включи показ местоположения в разделе «Друзья».
                </ThemedText>
              )}
              {error && (
                <ThemedText type="small" themeColor="danger">
                  {error}
                </ThemedText>
              )}
            </ThemedView>
          )}
        </View>

        <Pressable
          onPress={markHere}
          disabled={!current || saving}
          style={({ pressed }) => [
            styles.hereButton,
            { backgroundColor: theme.accent },
            (!current || saving) && styles.disabled,
            pressed && styles.pressed,
          ]}>
          <ThemedText style={styles.hereLabel}>Я здесь</ThemedText>
        </Pressable>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.three,
    gap: Spacing.two,
  },
  explanation: {
    alignItems: 'stretch',
  },
  locateRow: {
    alignItems: 'flex-end',
  },
  locateButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  locateLabel: {
    fontSize: 24,
    lineHeight: 28,
  },
  infoCard: {
    padding: Spacing.three,
    borderRadius: Spacing.four,
    gap: Spacing.one,
  },
  hereButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.three,
    borderRadius: Spacing.five,
  },
  hereLabel: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: 700,
  },
  pressed: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.5,
  },
});