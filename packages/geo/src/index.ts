/** GeoJSON coordinate order. Distances derived from these coordinates use metres. */
export type Position = readonly [longitude: number, latitude: number];

export interface RouteGeometry {
  readonly type: 'LineString';
  readonly coordinates: readonly [Position, Position, ...Position[]];
}

const radians = Math.PI / 180;
export function distanceMetres(a: Position, b: Position) {
  const latitude = (b[1] - a[1]) * radians;
  const longitude = (b[0] - a[0]) * radians;
  const h =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin(longitude / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function routeProgress(route: readonly Position[], point: Position) {
  let closest = { along: 0, offset: Infinity };
  let travelled = 0;
  const scale = Math.cos(point[1] * radians);
  for (let index = 1; index < route.length; index++) {
    const a = route[index - 1]!;
    const b = route[index]!;
    const dx = (b[0] - a[0]) * scale;
    const dy = b[1] - a[1];
    const norm = dx * dx + dy * dy;
    const fraction = norm
      ? Math.max(0, Math.min(1, ((point[0] - a[0]) * scale * dx + (point[1] - a[1]) * dy) / norm))
      : 0;
    const length = distanceMetres(a, b);
    const offset = distanceMetres(point, [a[0] + fraction * (b[0] - a[0]), a[1] + fraction * dy]);
    if (offset < closest.offset) closest = { along: travelled + fraction * length, offset };
    travelled += length;
  }
  return closest;
}
