export const formats = ["image/jpeg", "image/png", "image/webp", "image/heic"];
export const videoTypes: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
  "video/x-msvideo": "avi",
  "video/3gpp": "3gp",
  "video/x-m4v": "m4v",
};
export const videoLimit = 5 * 1024 * 1024 * 1024;
export const videoSeconds = 60;
export const videoLengthError =
  "Trim the video to 1 minute or less and try again.";
export const mediaTypes = [...formats, ...Object.keys(videoTypes)];
export const sizeLimit = (type: string) =>
  Object.hasOwn(videoTypes, type) ? videoLimit : maxSize;
export const extension = (type: string) =>
  videoTypes[type] || type.split("/")[1];
export const albumMemoryLimit = 2000;
export const thumbBatchSize = 4;
export const maxSize = 25 * 1024 * 1024;
// Leave room for multipart headers under Vercel's 4.5 MB request limit.
export const inlineLimit = 4 * 1024 * 1024;
type Person = { display_name: string; relationship: string };
export type Photo = {
  info?: import("./photoInfo").PhotoInfo;
  id: string;
  album_id: string;
  adaptive?: boolean;
  is_video?: boolean;
  rotation?: number;
  drive_sync_pending?: boolean;
  contribution_id?: string | null;
  uploader_id: string;
  caption: string;
  taken_at: string | null;
  memory_date?: string | null;
  created_at: string;
  profiles: Person;
};
type Space = {
  id: string;
  name: string;
  role: string;
  expires_at: string | null;
};
export type AlbumGrant = {
  id: string;
  family_id: string;
  album_id: string;
  valid_until: string | null;
};
export type Family = {
  accessList?: (AlbumGrant & { title: string })[];
  albumGrants?: (AlbumGrant & { email: string })[] | null;
  spaces: Space[];
  total?: number;
  links?: string[];
  current?: Space;
  drive?: {
    connected: boolean;
    account?: string;
    folder?: string;
    backed?: string;
    failed?: string;
    transfer?: { manager: string; ready: boolean };
  };
  me: { id: string; email: string; admin: boolean };
  profile: Person | null;
  albums: {
    id: string;
    title: string;
    memory?: string | null;
    parent_id?: string | null;
    cover: { id: string; rotation: number }[];
    stats: { count: number }[];
  }[];
  photos: Photo[];
  invites: { email: string; role: string; expires_at: string | null }[];
};
export type Note = {
  id: string;
  profiles: Person;
  body: string;
  created_at: string;
};
