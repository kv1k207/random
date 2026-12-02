import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { unlockAchievements } from '@/engine/achievements';
import { isBackendConfigured, supabase } from '@/supabase/client';
import { clearMyLocation } from '@/supabase/locations';
import { pushState } from '@/supabase/sync';
import {
  loadSession,
  registerAccount,
  signInWithLogin,
  type AuthResult,
} from '@/store/account';
import {
  clearStorage,
  loadJSON,
  removeJSON,
  saveJSON,
  StorageKeys,
} from '@/store/storage';
import { defaultStats, type Adventure, type Profile, type Stats, type VisitedPlace } from '@/types';

export type SyncStatus = 'off' | 'syncing' | 'synced' | 'offline';

type AppState = {
  profile: Profile | null;
  adventures: Adventure[];
  visitedPlaces: VisitedPlace[];
  stats: Stats;
  isHydrated: boolean;
  /** Есть ли активная сессия Supabase: без неё не показываем приложение. */
  isAuthed: boolean;
};

type AppContextValue = AppState & {
  completeOnboarding: (input: { name: string; emoji: string; interests: string[] }) => Promise<void>;
  addAdventure: (adventure: Adventure) => Promise<void>;
  completeTask: (adventureId: string, taskId: string) => Promise<void>;
  skipTask: (adventureId: string, taskId: string) => Promise<void>;
  skipAdventure: (adventureId: string) => Promise<void>;
  finishAdventure: (adventureId: string) => Promise<void>;
  addWalkedDistance: (adventureId: string, meters: number) => Promise<void>;
  addVisitedPlace: (place: VisitedPlace) => Promise<void>;
  saveFriendCode: (code: string) => Promise<void>;
  /** Включает/выключает показ своего местоположения друзьям на карте. */
  setShareLocation: (enabled: boolean) => Promise<void>;
  syncStatus: SyncStatus;
  isBackendConfigured: boolean;
  syncNow: () => Promise<void>;
  logout: () => Promise<void>;
  /** Вход по логину и паролю: аккаунт живёт на устройстве. */
  signIn: (login: string, password: string) => Promise<AuthResult>;
  /** Регистрация нового аккаунта на устройстве. */
  register: (login: string, password: string) => Promise<AuthResult>;
  /** Стирает локальный аккаунт и все данные: чтобы начать с чистого листа. */
  resetAccount: () => Promise<void>;
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>({
    profile: null,
    adventures: [],
    visitedPlaces: [],
    stats: defaultStats,
    isHydrated: false,
    isAuthed: false,
  });

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [session, profile, adventures, visitedPlaces, stats] = await Promise.all([
        loadSession(),
        loadJSON<Profile>(StorageKeys.profile),
        loadJSON<Adventure[]>(StorageKeys.adventures),
        loadJSON<VisitedPlace[]>(StorageKeys.visitedPlaces),
        loadJSON<Stats>(StorageKeys.stats),
      ]);

      if (cancelled) return;

      setState({
        profile,
        adventures: adventures ?? [],
        visitedPlaces: visitedPlaces ?? [],
        stats: { ...defaultStats, ...(stats ?? {}) },
        isAuthed: Boolean(session),
        isHydrated: true,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!state.isHydrated) return;
    const timeout = setTimeout(() => {
      void saveJSON(StorageKeys.adventures, state.adventures);
    }, 500);
    return () => clearTimeout(timeout);
  }, [state.adventures, state.isHydrated]);

  useEffect(() => {
    if (!state.isHydrated) return;
    const timeout = setTimeout(() => {
      void saveJSON(StorageKeys.stats, state.stats);
    }, 500);
    return () => clearTimeout(timeout);
  }, [state.stats, state.isHydrated]);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>('off');

  const withProfile = state.profile;

  useEffect(() => {
    if (!state.isHydrated || syncStatus !== 'synced' || !withProfile) return;
    const timeout = setTimeout(() => {
      void pushState({
        profile: withProfile,
        stats: state.stats,
        visitedPlaces: state.visitedPlaces,
        adventures: state.adventures,
      }).then((ok) => {
        if (!ok) setSyncStatus('offline');
      });
    }, 2000);
    return () => clearTimeout(timeout);
  }, [
    withProfile,
    state.adventures,
    state.stats,
    state.visitedPlaces,
    state.isHydrated,
    syncStatus,
  ]);

  const updateStats = (patch: (prev: Stats) => Stats) => {
    setState((prev) => {
      const stats = unlockAchievements(patch(prev.stats), prev.adventures);
      return { ...prev, stats };
    });
  };

  const value = useMemo<AppContextValue>(() => {
    return {
      ...state,
      completeOnboarding: async ({ name, emoji, interests }) => {
        const profile: Profile = {
          name: name.trim(),
          emoji,
          interests,
          createdAt: new Date().toISOString(),
        };

        await Promise.all([
          saveJSON(StorageKeys.profile, profile),
          saveJSON(StorageKeys.stats, defaultStats),
        ]);

        setState((prev) => ({ ...prev, profile, stats: defaultStats }));
      },
      addAdventure: async (adventure) => {
        await saveJSON(StorageKeys.adventures, [adventure, ...state.adventures]);
        setState((prev) => ({
          ...prev,
          adventures: [adventure, ...prev.adventures],
        }));
        updateStats((prev) => ({
          ...prev,
          totalAdventures: prev.totalAdventures + 1,
        }));
      },
      completeTask: async (adventureId, taskId) => {
        const now = new Date().toISOString();
        const next = state.adventures.map((adventure) =>
          adventure.id !== adventureId
            ? adventure
            : {
                ...adventure,
                tasks: adventure.tasks.map((item) =>
                  item.id !== taskId
                    ? item
                    : { ...item, status: 'done' as const, doneAt: now },
                ),
              },
        );
        const task = next.find((adventure) => adventure.id === adventureId)?.tasks.find(
          (item) => item.id === taskId,
        );
        await saveJSON(StorageKeys.adventures, next);
        setState((prev) => ({ ...prev, adventures: next }));
        if (task) {
          updateStats((prev) => ({
            ...prev,
            totalTasksDone: prev.totalTasksDone + 1,
            xp: prev.xp + task.xp,
          }));
        }
      },
      skipTask: async (adventureId, taskId) => {
        const next = state.adventures.map((adventure) =>
          adventure.id !== adventureId
            ? adventure
            : {
                ...adventure,
                tasks: adventure.tasks.map((item) =>
                  item.id !== taskId ? item : { ...item, status: 'skipped' as const },
                ),
              },
        );
        await saveJSON(StorageKeys.adventures, next);
        setState((prev) => ({ ...prev, adventures: next }));
      },
      skipAdventure: async (adventureId) => {
        const next = state.adventures.map((adventure) =>
          adventure.id !== adventureId
            ? adventure
            : { ...adventure, status: 'skipped' as const },
        );
        await saveJSON(StorageKeys.adventures, next);
        setState((prev) => ({ ...prev, adventures: next }));
      },
      finishAdventure: async (adventureId) => {
        const now = new Date().toISOString();
        const next = state.adventures.map((adventure) =>
          adventure.id !== adventureId
            ? adventure
            : { ...adventure, status: 'completed' as const, completedAt: now },
        );
        const walked = next.find((adventure) => adventure.id === adventureId)
          ?.walkedDistanceMeters;
        await saveJSON(StorageKeys.adventures, next);
        setState((prev) => ({ ...prev, adventures: next }));
        updateStats((prev) => ({
          ...prev,
          completedAdventures: prev.completedAdventures + 1,
          totalDistanceMeters: prev.totalDistanceMeters + (walked ?? 0),
        }));
      },
      addWalkedDistance: async (adventureId, meters) => {
        setState((prev) => ({
          ...prev,
          adventures: prev.adventures.map((adventure) =>
            adventure.id !== adventureId
              ? adventure
              : {
                  ...adventure,
                  walkedDistanceMeters:
                    (adventure.walkedDistanceMeters ?? 0) + meters,
                },
          ),
        }));
      },
      addVisitedPlace: async (place) => {
        const next = [place, ...state.visitedPlaces];
        await saveJSON(StorageKeys.visitedPlaces, next);
        setState((prev) => ({ ...prev, visitedPlaces: next }));
        updateStats((prev) => ({
          ...prev,
          totalPlacesVisited: prev.totalPlacesVisited + 1,
        }));
      },
      saveFriendCode: async (code) => {
        if (!state.profile || state.profile.friendCode === code) return;
        const next: Profile = { ...state.profile, friendCode: code };
        await saveJSON(StorageKeys.profile, next);
        setState((prev) => ({ ...prev, profile: next }));
      },
      setShareLocation: async (enabled) => {
        if (!state.profile || state.profile.shareLocation === enabled) return;
        const next: Profile = { ...state.profile, shareLocation: enabled };
        await saveJSON(StorageKeys.profile, next);
        setState((prev) => ({ ...prev, profile: next }));
        // При выключении сразу убираем свою точку с карты, чтобы друзья не видели её.
        if (!enabled) {
          await clearMyLocation();
        }
      },
      syncStatus,
      isBackendConfigured,
      syncNow: async () => {
        if (!isBackendConfigured || !state.profile) return;
        setSyncStatus('syncing');
        const ok = await pushState({
          profile: state.profile,
          stats: state.stats,
          visitedPlaces: state.visitedPlaces,
          adventures: state.adventures,
        });
        setSyncStatus(ok ? 'synced' : 'offline');
      },
      logout: async () => {
        if (supabase) {
          try {
            await supabase.auth.signOut();
          } catch {
            // Выход из облачной сессии не должен блокировать сброс локальных данных.
          }
        }
        setSyncStatus('off');
        setState({
          profile: null,
          adventures: [],
          visitedPlaces: [],
          stats: defaultStats,
          isHydrated: true,
          isAuthed: false,
        });
        await clearStorage();
      },
      signIn: async (login, password) => {
        const result = await signInWithLogin(login, password);
        // Без этого флага guard не переключится и экран входа останется висеть.
        if (result.ok) setState((prev) => ({ ...prev, isAuthed: true }));
        return result;
      },
      register: async (login, password) => {
        const result = await registerAccount(login, password);
        if (result.ok) setState((prev) => ({ ...prev, isAuthed: true }));
        return result;
      },
      resetAccount: async () => {
        await removeJSON(StorageKeys.account);
        await clearStorage();
        setSyncStatus('off');
        setState({
          profile: null,
          adventures: [],
          visitedPlaces: [],
          stats: defaultStats,
          isHydrated: true,
          isAuthed: false,
        });
      },
    };
  }, [state, syncStatus]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp должен вызываться внутри AppProvider');
  }
  return ctx;
}