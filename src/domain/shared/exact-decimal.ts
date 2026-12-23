import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "./domain-result.js";

const STRICT_DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function powerOfTen(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function normalizedParts(
  initialUnscaled: bigint,
  initialScale: number,
): Readonly<{ unscaledValue: bigint; scale: number }> {
  let unscaledValue = initialUnscaled;
  let scale = initialScale;

  if (unscaledValue === 0n) return { unscaledValue: 0n, scale: 0 };

  while (scale > 0 && unscaledValue % 10n === 0n) {
    unscaledValue /= 10n;
    scale -= 1;
  }

  return { unscaledValue, scale };
}

export class ExactDecimal {
  readonly unscaledValue: bigint;
  readonly scale: number;

  private constructor(unscaledValue: bigint, scale: number) {
    const normalized = normalizedParts(unscaledValue, scale);
    this.unscaledValue = normalized.unscaledValue;
    this.scale = normalized.scale;
    Object.freeze(this);
  }

  private static fromParts(unscaledValue: bigint, scale: number): ExactDecimal {
    return new ExactDecimal(unscaledValue, scale);
  }

  static parse(input: unknown): DomainResult<ExactDecimal> {
    if (typeof input !== "string") {
      return domainFailure(
        "INVALID_INPUT",
        "INVALID_EXACT_DECIMAL",
        "Exact decimal input must be a string.",
      );
    }

    const match = STRICT_DECIMAL_PATTERN.exec(input);
    if (match === null) {
      return domainFailure(
        "INVALID_INPUT",
        "INVALID_EXACT_DECIMAL",
        "Exact decimal input must use plain decimal notation without whitespace or separators.",
      );
    }

    const sign = match[1] === "-" ? -1n : 1n;
    const integerDigits = match[2];
    const fractionalDigits = match[3] ?? "";
    if (integerDigits === undefined) {
      return domainFailure(
        "INVALID_INPUT",
        "INVALID_EXACT_DECIMAL",
        "Exact decimal input is missing integer digits.",
      );
    }

    const unscaledValue = sign * BigInt(`${integerDigits}${fractionalDigits}`);
    return domainSuccess(ExactDecimal.fromParts(unscaledValue, fractionalDigits.length));
  }

  private alignedUnscaled(targetScale: number): bigint {
    return this.unscaledValue * powerOfTen(targetScale - this.scale);
  }

  add(other: ExactDecimal): ExactDecimal {
    const targetScale = Math.max(this.scale, other.scale);
    return ExactDecimal.fromParts(
      this.alignedUnscaled(targetScale) + other.alignedUnscaled(targetScale),
      targetScale,
    );
  }

  subtract(other: ExactDecimal): ExactDecimal {
    const targetScale = Math.max(this.scale, other.scale);
    return ExactDecimal.fromParts(
      this.alignedUnscaled(targetScale) - other.alignedUnscaled(targetScale),
      targetScale,
    );
  }

  compare(other: ExactDecimal): -1 | 0 | 1 {
    const targetScale = Math.max(this.scale, other.scale);
    const left = this.alignedUnscaled(targetScale);
    const right = other.alignedUnscaled(targetScale);
    if (left === right) return 0;
    return left < right ? -1 : 1;
  }

  equals(other: ExactDecimal): boolean {
    return this.compare(other) === 0;
  }

  toString(): string {
    if (this.scale === 0) return this.unscaledValue.toString();

    const sign = this.unscaledValue < 0n ? "-" : "";
    const digits = (this.unscaledValue < 0n ? -this.unscaledValue : this.unscaledValue)
      .toString()
      .padStart(this.scale + 1, "0");
    const splitAt = digits.length - this.scale;
    return `${sign}${digits.slice(0, splitAt)}.${digits.slice(splitAt)}`;
  }
}

export function parseExactDecimal(input: unknown): DomainResult<ExactDecimal> {
  return ExactDecimal.parse(input);
}
