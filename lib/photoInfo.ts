import { validDay } from "./memory";

export const infoLimits = {
  time: 8,
  location: 160,
  camera: 120,
  resolution: 40,
};
export type PhotoInfo = Record<keyof typeof infoLimits, string>;
export const infoKeys = Object.keys(infoLimits) as (keyof PhotoInfo)[];

export function parseInfo(value: unknown): PhotoInfo | null {
  if (!value || typeof value !== "object") return null;
  const info = value as PhotoInfo;
  const result = {} as PhotoInfo;
  for (const key of infoKeys) {
    if (typeof info[key] !== "string" || info[key].length > infoLimits[key])
      return null;
    result[key] = info[key].trim();
  }
  if (result.time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(result.time))
    return null;
  return result;
}

export function infoFromForm(form: FormData, suffix = "") {
  return parseInfo(
    Object.fromEntries(
      infoKeys.map((key) => [key, form.get("info-" + key + suffix)]),
    ),
  );
}

export function cameraStamp(value: unknown) {
  const match =
    typeof value === "string" &&
    value.match(
      /^(\d{4})[:-](\d\d)[:-](\d\d)[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)/,
    );
  if (!match) return null;
  const day = match.slice(1, 4).join("-");
  return validDay(day) ? day + "T" + match.slice(4, 7).join(":") : null;
}

export function photoInfo(values: {
  time?: string | null;
  make?: unknown;
  model?: unknown;
  width?: number;
  height?: number;
  latitude?: number;
  longitude?: number;
  city?: unknown;
  country?: unknown;
}): PhotoInfo {
  const { width, height, latitude, longitude } = values;
  const text = (s: unknown) =>
    typeof s === "string" ? s.replace(/[\x00-\x1f]/g, " ").trim() : "";
  const make = text(values.make),
    model = text(values.model);
  const gps =
    typeof latitude === "number" &&
    Math.abs(latitude) <= 90 &&
    typeof longitude === "number" &&
    Math.abs(longitude) <= 180
      ? latitude.toFixed(6) + ", " + longitude.toFixed(6)
      : "";
  const place = [text(values.city), text(values.country)]
    .filter(Boolean)
    .join(", ");
  return {
    time: cameraStamp(values.time)?.slice(11) ?? "",
    location: gps || place.slice(0, infoLimits.location),
    camera: (model.toLowerCase().startsWith(make.toLowerCase())
      ? model
      : [make, model].filter(Boolean).join(" ")
    ).slice(0, infoLimits.camera),
    resolution:
      width && height && width > 0 && height > 0 ? width + " × " + height : "",
  };
}

export async function extractPhotoInfo(
  input: File | Uint8Array,
  width?: number,
  height?: number,
) {
  const meta = await import("exifr")
    .then(({ default: exifr }) =>
      exifr.parse(input, {
        pick: [
          "DateTimeOriginal",
          "DateTimeDigitized",
          "Make",
          "Model",
          "ExifImageWidth",
          "ExifImageHeight",
          "GPSLatitude",
          "GPSLatitudeRef",
          "GPSLongitude",
          "GPSLongitudeRef",
          "City",
          "Country",
        ],
        iptc: true,
        reviveValues: false,
      }),
    )
    .catch(() => null);
  const taken_at =
    cameraStamp(meta?.DateTimeOriginal) || cameraStamp(meta?.DateTimeDigitized);
  return {
    taken_at,
    info: photoInfo({
      time: taken_at,
      make: meta?.Make,
      model: meta?.Model,
      width: width ?? meta?.ExifImageWidth,
      height: height ?? meta?.ExifImageHeight,
      latitude: meta?.latitude,
      longitude: meta?.longitude,
      city: meta?.City,
      country: meta?.Country,
    }),
  };
}
