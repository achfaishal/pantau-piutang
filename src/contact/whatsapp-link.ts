export type WhatsAppLinkInput = Readonly<{
  normalizedTarget: string;
  draft?: string;
}>;

const TARGET_PATTERN = /^[1-9]\d{7,14}$/;

/** Builds an official wa.me click-to-chat URL without performing any I/O. */
export function buildWhatsAppClickToChatUrl(input: WhatsAppLinkInput): string {
  if (!TARGET_PATTERN.test(input.normalizedTarget)) {
    throw new TypeError("WhatsApp target must be a validated international digit sequence.");
  }
  if (input.draft !== undefined && typeof input.draft !== "string") {
    throw new TypeError("WhatsApp draft must be text.");
  }
  const base = `https://wa.me/${input.normalizedTarget}`;
  return input.draft === undefined || input.draft.length === 0
    ? base
    : `${base}?text=${encodeURIComponent(input.draft)}`;
}
