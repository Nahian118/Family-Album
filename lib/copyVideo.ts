import type { Files } from "./drive";
import { startSession, sendPart } from "./resumable";
import { extension } from "./types";

// Drive ownership changes cross accounts. Keep only one block in memory.
export async function copyVideo(
  from: Files,
  to: Files,
  folder: string,
  stem: string,
  ref: {
    original: string;
    shared_copy: string;
    low_copy: string | null;
    mime: string;
    playlists: unknown;
  },
) {
  const created: string[] = [];
  async function copy(id: string, name: string, mime: string) {
    const source = await from.read(id);
    const size = Number(source.headers.get("content-length"));
    if (!source.body || !Number.isSafeInteger(size) || size <= 0)
      throw Error("Video size unavailable");
    const reader = source.body.getReader();
    try {
      const { url, id: destination } = await startSession(
        to,
        folder,
        stem + name,
        mime,
        size,
      );
      created.push(destination);
      const block = new Uint8Array(8 * 1024 * 1024);
      let filled = 0,
        offset = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        let i = 0;
        while (i < value.length) {
          const length = Math.min(value.length - i, block.length - filled);
          block.set(value.subarray(i, i + length), filled);
          filled += length;
          i += length;
          if (filled === block.length || offset + filled === size) {
            const result = await sendPart(
              url,
              size,
              offset,
              block.subarray(0, filled),
            );
            offset += filled;
            filled = 0;
            if (result.offset !== offset) throw Error("Incomplete video");
            if (offset === size && result.file?.id === destination)
              return destination;
          }
        }
      }
      throw Error("Incomplete video");
    } finally {
      await reader.cancel();
    }
  }
  try {
    const original = await copy(
      ref.original,
      " - original." + extension(ref.mime),
      ref.mime,
    );
    const shared_copy = await copy(ref.shared_copy, " - high.mp4", "video/mp4");
    const low_copy = ref.low_copy
      ? await copy(ref.low_copy, " - low.mp4", "video/mp4")
      : null;
    return {
      original,
      shared_copy,
      low_copy,
      playlists: ref.playlists,
      mime: ref.mime,
    };
  } catch (error) {
    await Promise.allSettled(created.map((id) => to.trash(id)));
    throw error;
  }
}
