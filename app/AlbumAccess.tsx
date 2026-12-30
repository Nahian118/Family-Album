import { useState, type FormEvent } from "react";
import type { Family, AlbumGrant } from "../lib/types";
import { albumPath, treeOrderAlbums } from "../lib/albums";

export function duration(end: string | null) {
  if (!end) return "Lifetime";
  return (
    (Date.parse(end) <= Date.now() ? "Expired " : "Until ") +
    new Date(end).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    })
  );
}
function day(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

function Choice({
  album,
  label,
  depth,
  grant,
  initial,
}: {
  album: Family["albums"][number];
  label: string;
  depth: number;
  grant?: AlbumGrant;
  initial: boolean;
}) {
  const [checked, check] = useState(initial);
  const [lifetime, keep] = useState(!grant?.valid_until);
  const [end, setEnd] = useState(grant?.valid_until ?? "");
  const expired =
    grant?.valid_until && Date.parse(grant.valid_until) <= Date.now();
  return (
    <div
      className="grant-choice"
      style={depth > 0 ? { marginLeft: Math.min(depth, 4) * 14 } : undefined}
    >
      <label>
        <input
          type="checkbox"
          name="albums"
          value={album.id}
          checked={checked}
          onChange={(e) => check(e.target.checked)}
        />
        <span>
          {label}
          {expired && " · " + duration(grant.valid_until)}
        </span>
      </label>
      {checked && (
        <>
          <label>
            <input
              type="checkbox"
              checked={lifetime}
              onChange={(e) => keep(e.target.checked)}
              aria-label={"Lifetime for " + label}
            />
            Lifetime
          </label>
          {!lifetime && (
            <label>
              Last day of access
              <input
                type="date"
                required
                min={day(new Date())}
                aria-label={"Last day for " + label}
                value={end ? day(new Date(end)) : ""}
                onChange={(e) =>
                  setEnd(
                    e.target.value
                      ? new Date(e.target.value + "T23:59:59.999").toISOString()
                      : "",
                  )
                }
              />
            </label>
          )}
          <input
            type="hidden"
            name={"until-" + album.id}
            value={lifetime ? "lifetime" : end}
          />
        </>
      )}
    </div>
  );
}

export function AlbumAccess({
  family,
  selected,
  person,
  submit,
}: {
  family: Family;
  selected?: string;
  person?: Family["invites"][number];
  submit: (action: string) => (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [role, choose] = useState(family.albumGrants ? "contributor" : "");
  const [editing, edit] = useState(false);
  const grants =
    family.albumGrants?.filter((g) => g.email === person?.email) ?? [];
  if (person && !editing)
    return (
      <>
        {grants.map((g) => (
          <p key={g.id}>
            {(albumPath(family.albums, g.album_id) ||
              family.albums.find((a) => a.id === g.album_id)?.title) +
              " · " +
              duration(g.valid_until)}
          </p>
        ))}
        <button className="text-[#91452c] underline" onClick={() => edit(true)}>
          {person.role === "member"
            ? "Limit to selected albums"
            : "Edit album access"}
        </button>
      </>
    );
  return (
    <form onSubmit={submit(person ? "setAlbums" : "invite")}>
      {person ? (
        <>
          <input type="hidden" name="email" value={person.email} />
          <input type="hidden" name="prior" value={person.role} />
          {person.role === "member" && (
            <p>
              Saving replaces full family access with the albums below. Existing
              uploads will be read-only.
            </p>
          )}
        </>
      ) : (
        <>
          <input
            type="email"
            name="email"
            aria-label="Google email"
            placeholder="Google email"
            required
          />
          <select
            name="role"
            required
            aria-label="Role"
            value={role}
            onChange={(e) => choose(e.target.value)}
          >
            {!family.albumGrants && (
              <option value="" disabled>
                Choose access
              </option>
            )}
            <option value="contributor" disabled={!family.albumGrants}>
              Album contributor · selected albums
            </option>
            <option value="member">Member · all albums</option>
            {family.current?.role === "owner" && (
              <option value="admin">Admin · all albums</option>
            )}
          </select>
          {!family.albumGrants && (
            <p>
              Selected album access is unavailable. Full family roles include
              every album.
            </p>
          )}
        </>
      )}
      {role === "contributor" && (
        <fieldset className="min-w-0">
          <legend>Choose one or more albums</legend>
          {family.albums.some((a) => a.parent_id) && (
            <p>Select each sub-album you want to share separately.</p>
          )}
          <p>
            Contributors can view previews and upload photos and videos. They
            can edit or delete only their own new uploads.
          </p>
          <p>
            Lifetime lasts until an admin removes access. Uncheck Lifetime to
            set an end date.
          </p>
          {!family.albums.length && <p>Create an album first.</p>}
          {treeOrderAlbums(family.albums).map(({ album, depth, path }) => {
            const grant = grants.find((g) => g.album_id === album.id);
            return (
              <Choice
                key={album.id}
                album={album}
                label={depth > 0 ? path : album.title}
                depth={depth}
                grant={grant}
                initial={
                  person
                    ? !!grant &&
                      (!grant.valid_until ||
                        Date.parse(grant.valid_until) > Date.now())
                    : album.id === selected
                }
              />
            );
          })}
        </fieldset>
      )}
      <button
        className="primary"
        disabled={role === "contributor" && !family.albums.length}
      >
        {person ? "Save album access" : "Add email"}
      </button>
      {person && (
        <button type="button" onClick={() => edit(false)}>
          Cancel
        </button>
      )}
    </form>
  );
}
