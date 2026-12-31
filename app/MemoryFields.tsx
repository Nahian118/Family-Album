import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { InfoFields } from "./PhotoInfo";
import { extractPhotoInfo, type PhotoInfo } from "../lib/photoInfo";

export type Draft = {
  file: File;
  key: string;
  original?: File;
  editing?: boolean;
  duration?: number | null;
};
export function MemoryFields({
  draft,
  remove,
  busy,
}: {
  draft: Draft;
  remove: () => void;
  busy: boolean;
}) {
  const { file, key } = draft;
  const container = useRef<HTMLFieldSetElement>(null);
  const [auto, setAuto] = useState<{
    taken_at: string | null;
    info: PhotoInfo;
  }>();
  const [date, setDate] = useState<string>();
  const [size, setSize] = useState("");
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (file.type.startsWith("video/")) return;
    const review = container.current?.closest("details");
    let active = true,
      started = false;
    function detect() {
      if (!review?.open || started) return;
      started = true;
      void extractPhotoInfo(file).then((result) => {
        if (active) setAuto(result);
      });
    }
    detect();
    review?.addEventListener("toggle", detect);
    return () => {
      active = false;
      review?.removeEventListener("toggle", detect);
    };
  }, [file]);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <fieldset ref={container} className="memory-fields" disabled={busy}>
      <div className="flex items-center gap-3">
        {file.type.startsWith("video/") ? (
          <span className="text-sm">▶ Video</span>
        ) : (
          preview && (
            <img
              src={preview}
              loading="lazy"
              className="size-20 rounded object-cover"
              alt=""
              onLoad={(e) => {
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth && naturalHeight)
                  setSize(naturalWidth + " × " + naturalHeight);
              }}
              onError={() => setPreview("")}
            />
          )
        )}
        <strong title={file.name} className="mr-auto text-sm">
          {file.name}
        </strong>
        <button
          type="button"
          aria-label={"Remove " + file.name}
          onClick={remove}
        >
          <X size={18} />
        </button>
      </div>
      <label>
        Write a memory <small>· optional</small>
        <textarea
          name={"caption-" + key}
          placeholder="What do you remember about this day?"
          rows={3}
          maxLength={500}
        />
      </label>
      <label>
        Memory date <small>· optional</small>
        <input
          type="date"
          name={"date-" + key}
          max="9999-12-31"
          value={date ?? auto?.taken_at?.slice(0, 10) ?? ""}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      {auto && (
        <>
          <input
            type="hidden"
            name={"auto-date-" + key}
            value={auto.taken_at?.slice(0, 10) ?? ""}
          />
          <InfoFields
            info={{ ...auto.info, resolution: auto.info.resolution || size }}
            suffix={"-" + key}
          />
        </>
      )}
    </fieldset>
  );
}
