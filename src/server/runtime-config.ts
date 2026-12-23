import { createRuntimeBusinessClock } from "./runtime-clock.js";

type D1Binding = Readonly<{ prepare(sql: string): unknown }>;

export type ProductionRuntimeEnvironment = Readonly<{
  DB?: unknown;
  APP_ORIGIN?: unknown;
  BUSINESS_TIMEZONE?: unknown;
  MAX_XLSX_BYTES?: unknown;
}>;

export type ValidatedProductionRuntimeConfig = Readonly<{
  database: D1Binding;
  appOrigin: string;
  businessTimeZone: string;
  maxXlsxBytes?: number;
}>;

export class RuntimeConfigurationError extends Error {
  readonly code = "RUNTIME_CONFIGURATION_ERROR";

  constructor(message: string) {
    super(message);
    this.name = "RuntimeConfigurationError";
  }
}

function requireD1Binding(value: unknown): D1Binding {
  if (typeof value !== "object" || value === null || typeof (value as { prepare?: unknown }).prepare !== "function") {
    throw new RuntimeConfigurationError("The required D1 binding is unavailable.");
  }
  return value as D1Binding;
}

function requireCanonicalHttpsOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    throw new RuntimeConfigurationError("APP_ORIGIN must be an explicit canonical HTTPS origin.");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new RuntimeConfigurationError("APP_ORIGIN must be an explicit canonical HTTPS origin.");
  }
  if (
    parsed.protocol !== "https:"
    || parsed.origin !== value
    || parsed.username.length > 0
    || parsed.password.length > 0
    || parsed.pathname !== "/"
    || parsed.search.length > 0
    || parsed.hash.length > 0
  ) {
    throw new RuntimeConfigurationError("APP_ORIGIN must be an explicit canonical HTTPS origin.");
  }
  return value;
}

function requireBusinessTimeZone(value: unknown): string {
  if (typeof value !== "string") {
    throw new RuntimeConfigurationError("BUSINESS_TIMEZONE must be an explicit valid IANA timezone.");
  }
  try {
    createRuntimeBusinessClock(value);
  } catch {
    throw new RuntimeConfigurationError("BUSINESS_TIMEZONE must be an explicit valid IANA timezone.");
  }
  return value;
}

function optionalMaxXlsxBytes(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw new RuntimeConfigurationError("MAX_XLSX_BYTES must be a positive integer byte count when configured.");
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new RuntimeConfigurationError("MAX_XLSX_BYTES must be a positive integer byte count when configured.");
  }
  return parsed;
}

export function validateProductionRuntimeConfig(
  environment: ProductionRuntimeEnvironment,
): ValidatedProductionRuntimeConfig {
  const database = requireD1Binding(environment.DB);
  const appOrigin = requireCanonicalHttpsOrigin(environment.APP_ORIGIN);
  const businessTimeZone = requireBusinessTimeZone(environment.BUSINESS_TIMEZONE);
  const maxXlsxBytes = optionalMaxXlsxBytes(environment.MAX_XLSX_BYTES);
  return Object.freeze({
    database,
    appOrigin,
    businessTimeZone,
    ...(maxXlsxBytes === undefined ? {} : { maxXlsxBytes }),
  });
}
