import { mkdirSync, writeFileSync } from "node:fs";
import cities from "cities.json";
import districts from "cities.json/admin2";
import { radiusKm, tileId, tileWidth, type Town } from "../lib/placeNames";

// GeoNames via cities.json (CC BY 4.0). Only public town data goes in these files.
const names = new Intl.DisplayNames(["en"], { type: "region" });
const districtNames = new Map(
  districts
    .filter((d) => d.code.startsWith("BD."))
    .map((d) => [d.code, d.name]),
);
const tiles = Array.from(
  { length: (180 * 360) / tileWidth ** 2 },
  (): Town[] => [],
);
const margin = radiusKm / 110;
for (const city of cities) {
  const lat = Number(city.lat),
    lon = Number(city.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  const country = names.of(city.country);
  const district = districtNames.get(
    [city.country, city.admin1, city.admin2].join("."),
  );
  const normalize = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/’/g, "'");
  const town =
    district && normalize(city.name) === normalize(district)
      ? district
      : city.name;
  const label = [town, district !== town ? district : null, country]
    .filter(Boolean)
    .join(", ");
  // Include border towns in adjacent tiles, including across the date line.
  const edge = Math.min(90, Math.abs(lat) + margin);
  const dx = Math.min(180, margin / Math.cos((edge * Math.PI) / 180));
  const ids = new Set<number>();
  for (const y of [lat - margin, lat + margin]) {
    for (let x = lon - dx; x < lon + dx; x += tileWidth) ids.add(tileId(y, x));
    ids.add(tileId(y, lon + dx));
  }
  for (const id of ids) tiles[id].push([lat, lon, label]);
}
mkdirSync("public/place-index", { recursive: true });
tiles.forEach((tile, id) =>
  writeFileSync("public/place-index/" + id + ".json", JSON.stringify(tile)),
);
