import type { Metadata } from "next";
import { previewLink } from "../../../lib/share";
import SharedAlbum from "../../shared/page";

export const dynamic = "force-dynamic";
export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const link = await previewLink(code).catch(() => null);
  if (!link) return { title: "Shared album · MemoryLane" };
  const locked = !!link.passhash;
  const title = locked
    ? "Password-protected album · MemoryLane"
    : link.albums.title + " · MemoryLane";
  const description = locked
    ? "Open this family album with the password from the sender."
    : "View this shared family album. No account or app needed.";
  const image = new URL("/album/" + code + "/cover.jpg", process.env.APP_URL)
    .href;
  return {
    title,
    description,
    openGraph: {
      type: "website",
      siteName: "MemoryLane",
      title,
      description,
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          type: "image/jpeg",
          alt: locked ? "MemoryLane" : "Shared album cover",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}
export default function AlbumLink() {
  return <SharedAlbum />;
}
