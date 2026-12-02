# План: вернуть 2GIS MapGL (натив + веб), откатить Leaflet

## Цель
Карта отображается на веб-версии проекта. На натив возвращается 2GIS MapGL (как было после init-коммита `aeffe33`), на веб реализуется через MapGL JS API напрямую (без `react-native-webview`, который на веб не работает). Откатываются изменения Leaflet.

## Текущее состояние
- `src/components/adventure-map.tsx` (натив) — Яндекс (`expo-yandex-mapkit`)
- `src/components/adventure-map.web.tsx` (веб) — моя Leaflet-реализацию (нужно откатить до заглушки, а затем заменить на 2GIS для веб)
- `package.json` — добавлены `leaflet`, `react-leaflet`, `@types/leaflet` (нужно удалить)
- `src/types/css.d.ts` — создан мною (нужно удалить)
- `react-native-2gis-mapgl` есть в зависимостях, но не импортируется в `src/`
- `.env` — только `EXPO_PUBLIC_YANDEX_MAPKIT_API_KEY`; `.env.example` — пустой `EXPO_PUBLIC_2GIS_MAPGL_KEY=`

## Почему 2GIS не работал на веб
`react-native-2gis-mapgl` рендерит `<WebView>` и общается через `window.ReactNativeWebView.postMessage`. На Expo Web такого моста нет, WebView не функционирует в браузере, поэтому веб был заглушкой «Карта доступна в мобильном приложении».

## Решение для веб
На веб-платформе подключать MapGL JS API напрямую:
- динамически загружать скрипт `https://mapgl.2gis.com/api/js/v1`
- создавать `mapgl.Map` в DOM-элементе (`<div id="map">`)
- использовать те же маркеры/полилинии, что и в нативной версии (`mapgl.Marker`, `mapgl.Polyline`, HTML-маркеры через `html`-контент)
- зеркалировать нативную логику камеры (подгон под цели, следование за пользователем, ресентер)

## Задачи

1. **Откатить Leaflet**
   - Восстановить `src/components/adventure-map.web.tsx` до заглушки из коммита `16c6e0d` (или cc59b40) — «Карта доступна в мобильном приложении»
   - Удалить из `package.json`/`package-lock.json`: `leaflet`, `react-leaflet`, `@types/leaflet`
   - Удалить `src/types/css.d.ts`
   - Установить зависимости чисто: `npm install` (или `npx expo install --fix`)

2. **Вернуть 2GIS на натив**
   - Восстановить `src/components/adventure-map.tsx` из коммита `16c6e0d` (использует `DMap`, `DHtmlMarker`, `DPolyline`, `DMapRef`, `EXPO_PUBLIC_2GIS_MAPGL_KEY`)
   - Убедиться, что `expo-yandex-mapkit` больше не используется в `adventure-map.tsx` (плагин в `app.json` можно оставить, если Яндекс нигде больше не нужен — иначе убрать плагин и ключ из `.env`)

3. **Ключ 2GIS**
   - Добавить `EXPO_PUBLIC_2GIS_MAPGL_KEY` в `.env.example` и `.env` (ключ выдаётся на dev.2gis.com; без ключа на натив показывается fallback «Карта 2ГИС не настроена»)
   - Пользователь должен получить ключ на dev.2gis.com с включёнными MapGL JS API и Map Tiles API

4. **Реализовать 2GIS на веб** (`src/components/adventure-map.web.tsx`)
   - Компонент `AdventureMap` с теми же пропсами (`AdventureMapProps`)
   - Загрузка скрипта `https://mapgl.2gis.com/api/js/v1` один раз (кеширование)
   - Рендер `<div id="map" style={{flex:1}}>` внутри `ThemedView`
   - После загрузки скрипта: `const map = new mapgl.Map("map", {key, center, zoom, lang: 'ru', style, ...})`
   - Маркеры: `mapgl.Marker` с HTML-контентом (точка пользователя, цели, посещённые места, друзья) — зеркально нативной `targetHtml`/`dotHtml`/`friendHtml`
   - Полилиния маршрута: `mapgl.Polyline`
   - Камера: `map.fitBounds`, `map.setView`/`map.flyTo`, следование за пользователем, ресентер через `recenterSignal`
   - SSR: возвращать `null` до монтирования (`useEffect(() => setIsMounted(true), [])`), чтобы не было `window is not defined`
   - Обработка ошибок: неверный ключ, отсутствие интернета

5. **Проверка**
   - `npx tsc --noEmit` — нет ошибок в `adventure-map.web.tsx`
   - `npx expo lint` — нет предупреждений/ошибок в файле карты
   - `npx expo start --web` — сервер стартует, нет `window is not defined`, карта отображается на `http://localhost:8081/(tabs)/map`

## Открытые вопросы (решать перед реализацией)

**Вопрос:** Как реализовывать 2GIS на веб?
**Рекомендация:** Подключать MapGL JS API напрямую (скрипт + `mapgl.Map` в DOM), обходя `react-native-webview`. Альтернатива — оставить веб заглушкой и сделать 2GIS только на натив (но тогда на веб карты не будет, что contradicts цели задачи).

## Риски
- Без валидного `EXPO_PUBLIC_2GIS_MAPGL_KEY` карта на натив покажет fallback, на веб — ошибку загрузки ключа
- CDN `mapgl.2gis.com` должен быть доступен; CORS при загрузке скрипта на веб обычно не проблема (скрипт загружается через `<script>`)
- `react-native-webview` остаётся в зависимостях (нужен `react-native-2gis-mapgl` на натив), это нормально

## Роли
- Данный план выполняется агентом с правами на правку кода (не этот сеанс — я в режиме планирования)
- После плана переключиться на implementation-агента
