import { useEffect, useState } from "react";
import { X } from "lucide-react";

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
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <fieldset className="memory-fields" disabled={busy}>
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
        <input type="date" name={"date-" + key} max="9999-12-31" />
      </label>
    </fieldset>
  );
}
