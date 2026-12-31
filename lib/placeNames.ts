export type Point = [number, number];
export type Town = [number, number, string];
export const radiusKm = 40;
export const tileWidth = 10;
const radians = Math.PI / 180;

export function coordinates(text: string): Point | null {
  const pair = text
    .trim()
    .match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
  if (!pair) return null;
  const lat = Number(pair[1]),
    lon = Number(pair[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

export function tileId(lat: number, lon: number) {
  const row = Math.floor(
    Math.min(179.999999, Math.max(0, lat + 90)) / tileWidth,
  );
  const column = Math.floor(((lon + 540) % 360) / tileWidth);
  return row * (360 / tileWidth) + column;
}

export function nearestPlace([lat, lon]: Point, towns: Town[]) {
  const cosLat = Math.cos(lat * radians);
  let best = Math.sin(radiusKm / (2 * 6371)) ** 2;
  let result = "";
  for (const [y, x, name] of towns) {
    const distance =
      Math.sin(((y - lat) * radians) / 2) ** 2 +
      cosLat * Math.cos(y * radians) * Math.sin(((x - lon) * radians) / 2) ** 2;
    if (distance < best) {
      best = distance;
      result = name;
    }
  }
  return result;
}
