export type ImportErrorTranslations = Record<string, string>;

const GENERIC_CODE_MAP: Record<string, string> = {
  ERR_GENERIC_IMPORT: 'genericImport',
  ERR_GENERIC_PARSE: 'genericParse',
  ERR_GENERIC_MATCH: 'genericMatch',
};

export function extractRawErrorMessage(err: unknown, fallbackCode = ''): string {
  if (typeof err === 'string') {
    const trimmed = err.trim();
    return trimmed || fallbackCode;
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallbackCode;
}

export function localizeImportError(
  raw: string,
  errors: ImportErrorTranslations,
  fallback: string
): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  const genericKey = GENERIC_CODE_MAP[trimmed];
  if (genericKey && Object.prototype.hasOwnProperty.call(errors, genericKey)) {
    return errors[genericKey];
  }

  if (Object.prototype.hasOwnProperty.call(errors, trimmed)) {
    return errors[trimmed];
  }

  const prefixed = /^(ERR_[A-Z0-9_]+):\s*(.+)$/.exec(trimmed);
  if (prefixed) {
    const [, code, detail] = prefixed;
    if (Object.prototype.hasOwnProperty.call(errors, code)) {
      return `${errors[code]} (${detail})`;
    }
  }

  return trimmed;
}
