export const formats = ["image/jpeg", "image/png", "image/webp", "image/heic"];
export const thumbBatchSize = 4;
export const maxSize = 25 * 1024 * 1024;
// Leave room for multipart headers under Vercel's 4.5 MB request limit.
export const inlineLimit = 4 * 1024 * 1024;
type Person = { display_name: string; relationship: string };
export type Photo = {
  id: string;
  album_id: string;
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
