export type SpeedUnit = 'mb' | 'kb';

export interface ParsedSpeedLimit {
  isUnlimited: boolean;
  amount: string;
  unit: SpeedUnit;
}

export function parseSpeedLimit(raw?: string): ParsedSpeedLimit {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (!trimmed || trimmed === 'unlimited') {
    return { isUnlimited: true, amount: '', unit: 'mb' };
  }

  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(mb|m|kb|k)?$/i);
  if (!match) {
    return { isUnlimited: true, amount: '', unit: 'mb' };
  }

  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) {
    return { isUnlimited: true, amount: '', unit: 'mb' };
  }

  const suffix = (match[2] ?? 'mb').toLowerCase();
  const unit: SpeedUnit = suffix.startsWith('k') ? 'kb' : 'mb';
  return { isUnlimited: false, amount: match[1], unit };
}

export function serializeSpeedLimit(
  isUnlimited: boolean,
  amount: string,
  unit: SpeedUnit
): string {
  if (isUnlimited) return 'unlimited';
  const parsed = Number(amount.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 'unlimited';
  }
  return `${parsed}${unit}`;
}
