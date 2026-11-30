export function duration(ms: number, style: "short" | "long" = "short"): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (style === "long") {
    if (sec < 60) return `${sec} s`;
    const minutes = Math.floor(sec / 60);
    if (minutes < 60) return sec % 60 ? `${minutes} min ${sec % 60} s` : `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  }
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function time(at: number | null | undefined): string {
  if (!at) return "";
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function dateTime(at: number | null | undefined): string {
  if (!at) return "";
  return new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
}
