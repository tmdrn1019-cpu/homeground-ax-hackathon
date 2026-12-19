import React, { useEffect, useMemo, useRef, useState } from 'react';

const ANIM_DURATION_MS = 900;

let loader;
function loadMap() {
  const key = import.meta.env.VITE_KAKAO_MAP_KEY;
  if (!key) return Promise.reject(new Error('No map key'));
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao.maps);
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timeout = setTimeout(() => reject(new Error('Map timeout')), 8000);
      script.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=' + encodeURIComponent(key);
      script.onload = () => {
        if (!window.kakao?.maps?.load) return reject(new Error('Map unavailable'));
        window.kakao.maps.load(() => {
          clearTimeout(timeout);
          resolve(window.kakao.maps);
        });
      };
      script.onerror = reject;
      document.head.append(script);
    }).catch((error) => {
      loader = null;
      throw error;
    });
  }
  return loader;
}

/**
 * Precompute cumulative distances along the path (with cos(lat) longitude scaling)
 * so the vehicle interpolates at constant speed and rotates accurately along turns.
 */
function buildRouteProfile(path) {
  const cumDist = [0];
  let total = 0;
  const meanLatRad = (path.reduce((s, p) => s + p.y, 0) / path.length) * (Math.PI / 180);
  const cosLat = Math.cos(meanLatRad);

  for (let i = 1; i < path.length; i += 1) {
    const dx = (path[i].x - path[i - 1].x) * cosLat;
    const dy = path[i].y - path[i - 1].y;
    total += Math.hypot(dx, dy);
    cumDist.push(total);
  }
  return { cumDist, total, cosLat };
}

function sampleRouteAt(path, profile, progress) {
  const clamped = Math.min(1, Math.max(0, progress));
  if (clamped <= 0 || profile.total <= 0) {
    const a = path[0];
    const b = path[1] || a;
    const angle = Math.atan2(-(b.y - a.y), (b.x - a.x) * profile.cosLat) * (180 / Math.PI);
    return { index: 0, point: a, angle };
  }
  if (clamped >= 1) {
    const a = path[path.length - 2] || path[0];
    const b = path[path.length - 1];
    const angle = Math.atan2(-(b.y - a.y), (b.x - a.x) * profile.cosLat) * (180 / Math.PI);
    return { index: path.length - 1, point: b, angle };
  }

  const target = clamped * profile.total;
  let lo = 0;
  let hi = profile.cumDist.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (profile.cumDist[mid] <= target) lo = mid;
    else hi = mid;
  }

  const d0 = profile.cumDist[lo];
  const d1 = profile.cumDist[lo + 1];
  const frac = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
  const a = path[lo];
  const b = path[lo + 1];
  const point = {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
  };
  // Look slightly ahead for smoother heading on tiny road segments
  const lookAhead = path[Math.min(path.length - 1, lo + 2)] || b;
  const dx = (lookAhead.x - a.x) * profile.cosLat;
  const dy = lookAhead.y - a.y;
  const angle = Math.atan2(-dy, dx) * (180 / Math.PI);
  return { index: lo, point, angle };
}

function createCarElement() {
  const el = document.createElement('div');
  el.className = 'route-car-marker';
  el.innerHTML =
    '<svg width="26" height="16" viewBox="0 0 26 16" fill="none" xmlns="http://www.w3.org/2000/svg">' +
    '<rect x="1.5" y="2.5" width="23" height="11" rx="4.5" fill="#FFFFFF" stroke="#003B90" stroke-width="2"/>' +
    '<rect x="7.5" y="4.5" width="9" height="7" rx="2" fill="#DCE9FF"/>' +
    '<rect x="18" y="4.5" width="3.5" height="7" rx="1.2" fill="#003B90"/>' +
    '</svg>';
  return el;
}

/**
 * Fallback simplified stylized route SVG when Kakao JS SDK cannot load
 * (e.g. unregistered localhost/IP domain or offline mode). Preserves real road polyline & car animation.
 */
function FallbackSvgRoute({ path }) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [progress, setProgress] = useState(reduced ? 1 : 0);

  const geometry = useMemo(() => {
    const profile = buildRouteProfile(path);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of path) {
      const px = p.x * profile.cosLat;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const spanX = Math.max(0.0005, maxX - minX);
    const spanY = Math.max(0.0005, maxY - minY);
    const padX = 28;
    const padY = 26;
    const width = 320;
    const height = 178;
    const scale = Math.min((width - padX * 2) / spanX, (height - padY * 2) / spanY);
    const offsetX = (width - spanX * scale) / 2;
    const offsetY = (height - spanY * scale) / 2;

    const project = (p) => ({
      sx: offsetX + (p.x * profile.cosLat - minX) * scale,
      sy: height - (offsetY + (p.y - minY) * scale),
    });

    const screenPts = path.map(project);
    return { profile, project, screenPts, width, height };
  }, [path]);

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return undefined;
    }
    let frame;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, Math.max(0, (now - start) / ANIM_DURATION_MS));
      setProgress(p);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [path, reduced]);

  const sample = sampleRouteAt(path, geometry.profile, progress);
  const currentScreen = geometry.project(sample.point);
  const drawnPts = [...geometry.screenPts.slice(0, sample.index + 1), currentScreen];
  const fullPolyline = geometry.screenPts.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ');
  const activePolyline = drawnPts.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ');
  const firstPt = geometry.screenPts[0];
  const lastPt = geometry.screenPts[geometry.screenPts.length - 1];

  return (
    <div className="route-map route-map--fallback" aria-label="출발지에서 목적지까지 간략 자동차 경로">
      <svg viewBox={`0 0 ${geometry.width} ${geometry.height}`} className="route-fallback-svg">
        <defs>
          <pattern id="route-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(0,59,144,0.06)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={geometry.width} height={geometry.height} fill="#EDF1F6" />
        <rect width={geometry.width} height={geometry.height} fill="url(#route-grid)" />
        <polyline points={fullPolyline} fill="none" stroke="rgba(0,59,144,0.18)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <polyline points={activePolyline} fill="none" stroke="#003B90" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={firstPt.sx} cy={firstPt.sy} r="5" fill="#003B90" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx={lastPt.sx} cy={lastPt.sy} r="5" fill="#003B90" stroke="#FFFFFF" strokeWidth="2" />
        <g transform={`translate(${firstPt.sx}, ${Math.max(16, firstPt.sy - 14)})`}>
          <rect x="-17" y="-11" width="34" height="18" rx="6" fill="#003B90" />
          <text x="0" y="2" textAnchor="middle" fill="#FFFFFF" fontSize="10" fontWeight="700">출발</text>
        </g>
        <g transform={`translate(${lastPt.sx}, ${Math.max(16, lastPt.sy - 14)})`}>
          <rect x="-17" y="-11" width="34" height="18" rx="6" fill="#003B90" />
          <text x="0" y="2" textAnchor="middle" fill="#FFFFFF" fontSize="10" fontWeight="700">도착</text>
        </g>
        {!reduced && progress < 1 && (
          <g transform={`translate(${currentScreen.sx}, ${currentScreen.sy}) rotate(${sample.angle})`}>
            <rect x="-12" y="-6.5" width="24" height="13" rx="4.5" fill="#FFFFFF" stroke="#003B90" strokeWidth="2" />
            <rect x="-5" y="-4" width="8.5" height="8" rx="1.8" fill="#DCE9FF" />
            <rect x="5" y="-4" width="3.5" height="8" rx="1.2" fill="#003B90" />
          </g>
        )}
      </svg>
    </div>
  );
}

export default function RouteMap({ path }) {
  const element = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!Array.isArray(path) || path.length < 2) return undefined;
    const node = element.current;
    if (!node) return undefined;

    let cancelled = false;
    let frame;
    let observer;
    const layers = [];
    const profile = buildRouteProfile(path);

    loadMap()
      .then((maps) => {
        if (cancelled) return;
        const points = path.map((p) => new maps.LatLng(p.y, p.x));
        const bounds = new maps.LatLngBounds();
        points.forEach((point) => bounds.extend(point));

        const map = new maps.Map(node, {
          center: points[0],
          draggable: false,
          scrollwheel: false,
          disableDoubleClickZoom: true,
        });
        const fit = () => {
          map.relayout();
          map.setBounds(bounds, 34, 34, 34, 34);
        };
        fit();
        observer = new ResizeObserver(fit);
        observer.observe(node);

        // Background full route ghost line for visual clarity while drawing
        const ghostLine = new maps.Polyline({
          map,
          path: points,
          strokeColor: '#003B90',
          strokeOpacity: 0.2,
          strokeWeight: 5,
        });
        layers.push(ghostLine);

        const line = new maps.Polyline({
          map,
          path: points,
          strokeColor: '#003B90',
          strokeOpacity: 0.95,
          strokeWeight: 5,
        });
        layers.push(line);

        for (const [label, position] of [
          ['출발', points[0]],
          ['도착', points[points.length - 1]],
        ]) {
          const content = document.createElement('span');
          content.className = 'route-pin';
          content.textContent = label;
          layers.push(new maps.CustomOverlay({ map, position, content, yAnchor: 1.3 }));
        }

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

        const carEl = createCarElement();
        const car = new maps.CustomOverlay({ map, position: points[0], content: carEl, xAnchor: 0.5, yAnchor: 0.5 });
        layers.push(car);

        const start = performance.now();
        const draw = (now) => {
          const progress = Math.min(1, Math.max(0, (now - start) / ANIM_DURATION_MS));
          const sample = sampleRouteAt(path, profile, progress);
          const curLatLng = new maps.LatLng(sample.point.y, sample.point.x);
          line.setPath([...points.slice(0, sample.index + 1), curLatLng]);
          car.setPosition(curLatLng);
          carEl.style.transform = `rotate(${sample.angle.toFixed(1)}deg)`;
          if (progress < 1) {
            frame = requestAnimationFrame(draw);
          } else {
            line.setPath(points);
            car.setMap(null);
          }
        };
        draw(start);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      layers.forEach((layer) => layer.setMap(null));
      node.replaceChildren();
    };
  }, [path]);

  if (!Array.isArray(path) || path.length < 2) {
    return <small>지도 표시가 어려워 거리와 시간만 안내합니다.</small>;
  }
  if (failed) {
    return <FallbackSvgRoute path={path} />;
  }
  return <div ref={element} className="route-map" aria-label="출발지에서 목적지까지 자동차 경로" />;
}
