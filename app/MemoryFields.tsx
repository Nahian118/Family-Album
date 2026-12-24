import { useEffect, useState } from "react";
import { X } from "lucide-react";

export type Draft = { file: File; key: string };
export function MemoryFields({
  draft,
  remove,
  busy,
  dates,
}: {
  draft: Draft;
  remove: () => void;
  busy: boolean;
  dates: boolean;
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
        {preview && (
          <img
            src={preview}
            loading="lazy"
            className="size-20 rounded object-cover"
            alt=""
            onError={() => setPreview("")}
          />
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
        Write a memory
        <textarea
          name={"caption-" + key}
          placeholder="What do you remember about this day?"
          required
          rows={3}
          maxLength={500}
        />
      </label>
      {dates && (
        <label>
          Memory date <small>· optional</small>
          <input type="date" name={"date-" + key} max="9999-12-31" />
        </label>
      )}
    </fieldset>
  );
}
