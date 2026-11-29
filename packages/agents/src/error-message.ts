export function errorMessage(raw: string): string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return raw;
  }
  let message: string | undefined;
  while (value !== null && typeof value === "object") {
    const fields = value as Record<string, unknown>;
    if (typeof fields.message === "string" && fields.message.trim()) message = fields.message.trim();
    value = fields.data;
  }
  return message ?? raw;
}
