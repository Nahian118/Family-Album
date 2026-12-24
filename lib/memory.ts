export function validDay(value: string) {
  if (!/^(?!0000)\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value + "T00:00:00Z");
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}
export function memoryDay(photo: {
  memory_date?: string | null;
  taken_at?: string | null;
  created_at: string;
}) {
  return (photo.memory_date || photo.taken_at || photo.created_at).slice(0, 10);
}
export function dayLabel(value: string, uploaded = false) {
  const date = new Date(value.slice(0, 10) + "T12:00:00Z").toLocaleDateString(
    "en-GB",
    { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" },
  );
  return (uploaded ? "Uploaded " : "") + date;
}
