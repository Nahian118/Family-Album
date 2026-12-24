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
const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
});
export function dayLabel(value: string, uploaded = false) {
  const day = new Date(value.slice(0, 10) + "T12:00:00Z");
  const date = Number.isNaN(day.getTime())
    ? "Unknown date"
    : formatter.format(day);
  return (uploaded ? "Uploaded " : "") + date;
}
