import Info from "../Info";
export const metadata = {
  title: "MemoryLane · Private family photo albums",
};
export default function About() {
  return (
    <Info>
      <h1>MemoryLane</h1>
      <p className="text-lg">
        A private photo album for the people who know the stories behind the
        pictures.
      </p>
      <img
        src="/cover.webp"
        alt=""
        className="rounded-xl w-full h-64 object-cover my-7"
      />
      <p>
        Collect photos from a reunion, add names and dates, and watch a
        slideshow together. Each family chooses who can join. Ask a family admin
        to invite your Google email before signing in.
      </p>
      <h2>Where your photos live</h2>
      <p>
        The family owner connects Google Drive to keep originals and backups in
        their own account. Family members use Google to sign in and see
        processed copies. An owner or admin can also share an album with guests
        by link.
      </p>
      <h2>Photo locations</h2>
      <p>
        We match GPS coordinates to nearby places using a regional index adapted
        from the <a href="https://www.geonames.org/">GeoNames</a> dataset via{" "}
        <a href="https://www.npmjs.com/package/cities.json">cities.json</a>{" "}
        under{" "}
        <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
        Place names are approximate and can be edited.
      </p>
      <div className="mt-7 flex flex-wrap gap-5">
        <a href="/login" className="primary">
          Open MemoryLane
        </a>
        <a href="/privacy">How we use your data</a>
      </div>
    </Info>
  );
}
