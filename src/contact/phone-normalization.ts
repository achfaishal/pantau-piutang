export const PHONE_VALIDITY_REASONS = Object.freeze({
  MISSING: "MISSING",
  MALFORMED_INTERNATIONAL_NUMBER: "MALFORMED_INTERNATIONAL_NUMBER",
});

export type PhoneValidityReason =
  (typeof PHONE_VALIDITY_REASONS)[keyof typeof PHONE_VALIDITY_REASONS];

export type NormalizedWhatsAppPhone =
  | Readonly<{
      valid: true;
      rawPhone: string;
      displayPhone: string;
      normalizedWhatsAppTarget: string;
      reason: null;
    }>
  | Readonly<{
      valid: false;
      rawPhone: string | null;
      displayPhone: string | null;
      normalizedWhatsAppTarget: null;
      reason: PhoneValidityReason;
    }>;

const INTERNATIONAL_TARGET_PATTERN = /^[1-9]\d{7,14}$/;
const DISPLAY_SEPARATORS_PATTERN = /[\s().-]/g;
const ALLOWED_PHONE_TEXT_PATTERN = /^[+\d\s().-]+$/;

function invalidPhone(rawPhone: string, displayPhone: string): NormalizedWhatsAppPhone {
  return Object.freeze({
    valid: false,
    rawPhone,
    displayPhone,
    normalizedWhatsAppTarget: null,
    reason: PHONE_VALIDITY_REASONS.MALFORMED_INTERNATIONAL_NUMBER,
  });
}

function normalizePhone(input: unknown, allowIndonesianLocal: boolean): NormalizedWhatsAppPhone {
  if (typeof input !== "string" || input.trim().length === 0) {
    return Object.freeze({
      valid: false,
      rawPhone: typeof input === "string" ? input : null,
      displayPhone: null,
      normalizedWhatsAppTarget: null,
      reason: PHONE_VALIDITY_REASONS.MISSING,
    });
  }

  const rawPhone = input;
  const trimmed = input.trim();
  if (!ALLOWED_PHONE_TEXT_PATTERN.test(trimmed)) return invalidPhone(rawPhone, trimmed);
  const compact = trimmed.replace(DISPLAY_SEPARATORS_PATTERN, "");
  if ((compact.match(/\+/g)?.length ?? 0) > 1) return invalidPhone(rawPhone, trimmed);

  let target: string;
  if (compact.startsWith("+")) {
    target = compact.slice(1);
  } else if (compact.startsWith("08") && allowIndonesianLocal) {
    target = `62${compact.slice(1)}`;
  } else {
    target = compact;
  }
  if (!INTERNATIONAL_TARGET_PATTERN.test(target)) return invalidPhone(rawPhone, trimmed);

  return Object.freeze({
    valid: true,
    rawPhone,
    displayPhone: `+${target}`,
    normalizedWhatsAppTarget: target,
    reason: null,
  });
}

/**
 * Normalizes new contact input. Indonesia is the LOCKED default only for the
 * explicit domestic mobile form 08...; every other accepted value already
 * carries international country digits, with or without a leading plus.
 */
export function normalizeWhatsAppPhone(input: unknown): NormalizedWhatsAppPhone {
  return normalizePhone(input, true);
}

/**
 * Validates persisted values without retroactively interpreting legacy local
 * text. New writes are stored in canonical +<international digits> form.
 */
export function normalizeStoredWhatsAppPhone(input: unknown): NormalizedWhatsAppPhone {
  return normalizePhone(input, false);
}

export function maskPhone(displayPhone: string): string {
  const visibleTail = Math.min(4, Math.max(2, displayPhone.length - 1));
  const prefixLength = displayPhone.startsWith("+") ? 3 : 2;
  if (displayPhone.length <= prefixLength + visibleTail) return displayPhone;
  return `${displayPhone.slice(0, prefixLength)}${"*".repeat(displayPhone.length - prefixLength - visibleTail)}${displayPhone.slice(-visibleTail)}`;
}
