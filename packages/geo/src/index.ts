/** GeoJSON coordinate order. Distances derived from these coordinates use metres. */
export type Position = readonly [longitude: number, latitude: number];

export interface RouteGeometry {
  readonly type: 'LineString';
  readonly coordinates: readonly [Position, Position, ...Position[]];
}
