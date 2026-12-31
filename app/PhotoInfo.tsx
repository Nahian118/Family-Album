import { useEffect, useRef, useState } from "react";
import { Clock, MapPin, Camera, Scan } from "lucide-react";
import {
  coordinates,
  nearestPlace,
  tileId,
  type Town,
} from "../lib/placeNames";
import {
  infoKeys,
  infoLimits,
  parseInfo,
  type PhotoInfo,
} from "../lib/photoInfo";

const labels = {
  time: "Time taken",
  location: "Location",
  camera: "Camera or phone",
  resolution: "Image size",
};
const icons = {
  time: Clock,
  location: MapPin,
  camera: Camera,
  resolution: Scan,
};

const regions = new Map<number, Promise<Town[]>>();
function usePlaceName(location: string) {
  const [match, setMatch] = useState<{ source: string; name: string }>();
  useEffect(() => {
    const point = coordinates(location);
    if (!point) return;
    const id = tileId(...point);
    let request = regions.get(id);
    if (!request) {
      request = fetch("/place-index/" + id + ".json", {
        credentials: "omit",
      }).then((response) => {
        if (!response.ok) throw Error("No place index");
        return response.json();
      });
      if (regions.size >= 8) regions.delete(regions.keys().next().value!);
      regions.set(id, request);
    }
    let active = true;
    void request
      .then((towns) => {
        if (active)
          setMatch({ source: location, name: nearestPlace(point, towns) });
      })
      .catch(() => {
        regions.delete(id);
        if (active) setMatch({ source: location, name: "" });
      });
    return () => {
      active = false;
    };
  }, [location]);
  if (!coordinates(location)) return location;
  return match?.source === location ? match.name : undefined;
}

export function InfoFields({
  info,
  suffix = "",
}: {
  info: PhotoInfo;
  suffix?: string;
}) {
  const [changed, mark] = useState<string[]>([]);
  const place = usePlaceName(info.location);
  const [edited, setEdited] = useState<string>();
  function change(key: string) {
    mark((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }
  return (
    <>
      {changed.length > 0 && (
        <input
          type="hidden"
          name={"edit_info" + suffix}
          value={changed.join(",")}
        />
      )}
      {infoKeys.map((key) =>
        key === "location" ? (
          <div key={key}>
            <label>
              Location
              <input
                type="text"
                maxLength={infoLimits.location}
                placeholder={
                  place === undefined ? "Finding place…" : "Place name"
                }
                value={edited ?? place ?? ""}
                onChange={(e) => {
                  setEdited(e.target.value);
                  change(key);
                }}
              />
            </label>
            {/* Editing other fields must preserve the exact point for the map. */}
            <input
              type="hidden"
              name={"info-location" + suffix}
              value={edited ?? info.location}
            />
            {edited === undefined && coordinates(info.location) && (
              <small>
                Nearest available place. You can enter a more precise name.
              </small>
            )}
          </div>
        ) : (
          <label key={key}>
            {labels[key]}
            <input
              name={"info-" + key + suffix}
              type={key === "time" ? "time" : "text"}
              step={key === "time" ? 1 : undefined}
              maxLength={infoLimits[key]}
              defaultValue={info[key]}
              placeholder={
                key === "resolution" ? "e.g. 4000 × 3000" : undefined
              }
              onChange={() => change(key)}
            />
          </label>
        ),
      )}
      <small>
        Everyone who can view this photo can see these details, including
        guests.
      </small>
    </>
  );
}

export function MemoryLocation({
  location,
  caption,
  card = false,
}: {
  location?: string;
  caption: string;
  card?: boolean;
}) {
  const place = usePlaceName(location ?? "");
  if (!location) return null;
  const label =
    place === undefined
      ? "Finding place…"
      : place || (card ? "Map location" : "View on map");
  return (
    <div className={"memory-location" + (caption.trim() ? " compact" : "")}>
      <MapPin size={15} aria-hidden="true" />
      {card ? (
        <div>{label}</div>
      ) : (
        <a
          href={
            "https://www.google.com/maps/search/?api=1&query=" +
            encodeURIComponent(location)
          }
          target="_blank"
          rel="noreferrer"
          title="Open in Google Maps"
        >
          {label}
        </a>
      )}
    </div>
  );
}

export function CardMemory({
  photo,
  date,
  token,
}: {
  photo: { id: string; caption: string; is_video?: boolean; info?: PhotoInfo };
  date: string;
  token?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const lookup = !photo.is_video && !photo.info;
  useEffect(() => {
    if (!lookup || visible || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [lookup, visible]);
  const { info } = usePhotoInfo(
    lookup && visible ? photo.id : undefined,
    token,
  );
  return (
    <div ref={ref}>
      <span>{date}</span>
      {photo.caption.trim() && <p>{photo.caption}</p>}
      <MemoryLocation
        card
        location={(photo.info ?? info)?.location}
        caption={photo.caption}
      />
    </div>
  );
}

export function InfoList({ info }: { info: PhotoInfo }) {
  const fields = infoKeys.filter((key) => key !== "location" && info[key]);
  if (!fields.length) return null;
  return (
    <dl className="photo-info">
      {fields.map((key) => {
        const Icon = icons[key];
        const value = info[key];
        return (
          <div key={key}>
            <dt>
              <Icon size={16} aria-hidden="true" />
              <span className="sr-only">{labels[key]}</span>
            </dt>
            <dd>{value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function usePhotoInfo(id: string | undefined, guestToken?: string) {
  const [info, set] = useState<PhotoInfo | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    set(undefined);
    const [key, proof] = (guestToken || "").split("|");
    void fetch(
      (guestToken ? "/api/shared" : "/api") +
        "?photo=" +
        encodeURIComponent(id) +
        "&info",
      {
        signal: abort.signal,
        cache: "no-store",
        redirect: "error",
        credentials: guestToken ? "omit" : "same-origin",
        headers: guestToken
          ? {
              Authorization: "Bearer " + key,
              ...(proof ? { "X-Album-Session": proof } : {}),
            }
          : undefined,
      },
    )
      .then(async (res) => {
        const value = res.ok ? parseInfo(await res.json()) : null;
        if (!abort.signal.aborted) set(value);
      })
      .catch(() => {
        if (!abort.signal.aborted) set(null);
      });
    return () => abort.abort();
  }, [id, guestToken, attempt]);
  return { info, retry: () => retry((n) => n + 1) };
}

export function GuestInfo({
  id,
  token,
  caption,
}: {
  id: string;
  token: string;
  caption: string;
}) {
  const { info } = usePhotoInfo(id, token);
  return info ? (
    <>
      <MemoryLocation location={info.location} caption={caption} />
      <InfoList info={info} />
    </>
  ) : null;
}
