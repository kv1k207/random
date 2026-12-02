export type MapPoint = { lat: number; lng: number };

export type AdventureTarget = MapPoint & { id: string; label?: string };

export type VisitedMapPoint = MapPoint & { id: string; name?: string };

export type FriendMapPoint = MapPoint & { id: string; name?: string; emoji?: string };

export type AdventureMapProps = {
  targets: AdventureTarget[];
  route: MapPoint[];
  visited: VisitedMapPoint[];
  /** Точки друзей, которые включили показ своего местоположения. */
  friends?: FriendMapPoint[];
  user: MapPoint | null;
  accent: string;
  /** Каждое увеличение значения заново центрирует карту на пользователе. */
  recenterSignal?: number;
};