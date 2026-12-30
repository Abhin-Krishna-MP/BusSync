import { useEffect, useRef } from 'react';

type Point = readonly [number, number];

export function RouteMap({
  route,
  trail = [],
  stops = [],
  bus,
  vehicles = [],
}: {
  route: Point[];
  trail?: Point[];
  stops?: Point[];
  bus?: Point;
  vehicles?: { point: Point; state: string }[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    const points = [
      ...route,
      ...trail,
      ...stops,
      ...vehicles.map((vehicle) => vehicle.point),
      ...(bus ? [bus] : []),
    ];
    const { width, height } = target;
    context.fillStyle = '#f1f5f9';
    context.fillRect(0, 0, width, height);
    if (!points.length) return;
    const longitude = points.map((point) => point[0]);
    const latitude = points.map((point) => point[1]);
    const correction = Math.cos((latitude[0]! * Math.PI) / 180);
    const west = Math.min(...longitude);
    const south = Math.min(...latitude);
    const dx = (Math.max(...longitude) - west) * correction;
    const dy = Math.max(...latitude) - south;
    const scale = Math.min(
      (width - 52) / Math.max(dx, 0.00001),
      (height - 52) / Math.max(dy, 0.00001),
    );
    function project([lon, lat]: Point): Point {
      return [
        (width - dx * scale) / 2 + (lon - west) * correction * scale,
        (height + dy * scale) / 2 - (lat - south) * scale,
      ];
    }
    function drawLine(line: Point[], color: string, lineWidth: number, dash: number[] = []) {
      context!.strokeStyle = color;
      context!.lineWidth = lineWidth;
      context!.lineJoin = 'round';
      context!.lineCap = 'round';
      context!.setLineDash(dash);
      context!.beginPath();
      line.forEach((point, index) => {
        const [x, y] = project(point);
        if (!index) context!.moveTo(x, y);
        else context!.lineTo(x, y);
      });
      context!.stroke();
    }
    drawLine(route, '#596980', 3, [9, 7]);
    drawLine(trail, '#0069a8', 5);
    function marker(point: Point, fill: string, radius: number) {
      const [x, y] = project(point);
      context!.beginPath();
      context!.fillStyle = fill;
      context!.arc(x, y, radius, 0, 2 * Math.PI);
      context!.fill();
    }
    context.setLineDash([]);
    stops.forEach((point) => {
      marker(point, '#334155', 6);
      marker(point, '#fff', 3);
    });
    vehicles.forEach((vehicle) => {
      marker(vehicle.point, '#fff', 10);
      marker(vehicle.point, vehicle.state === 'live' ? '#007582' : '#8a5632', 7);
    });
    if (bus) {
      marker(bus, '#fff', 11);
      marker(bus, '#0069a8', 8);
    }
  }, [route, stops, trail, bus, vehicles]);

  return (
    <figure style={{ margin: 0 }}>
      <canvas
        ref={canvas}
        width={900}
        height={430}
        style={{ width: '100%', borderRadius: 12 }}
        role="img"
        aria-label={
          vehicles.length
            ? 'Latest reported locations of scoped fleet vehicles'
            : 'Route diagram showing the planned route, observed trail and latest bus position'
        }
      />
      <figcaption>
        {vehicles.length
          ? 'Teal indicates live locations. Brown indicates stale or offline locations.'
          : 'Dashed line indicates the planned route. Blue indicates observed travel.'}
      </figcaption>
    </figure>
  );
}
