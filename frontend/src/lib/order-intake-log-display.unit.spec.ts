import { describe, expect, it } from 'vitest';

import {
  channelLabel,
  formatReceivedAt,
  hasLengthMismatch,
  outcomeLabel,
  outcomeTone,
  prettyJsonString,
  transportWarnings,
  sentCurrencyLabel,
} from './order-intake-log-display';

describe('order-intake-log-display', () => {
  it('labels channels and outcomes', () => {
    expect(channelLabel('client_import')).toBe('Client import');
    expect(channelLabel('api')).toBe('API');
    expect(channelLabel('weird')).toBe('weird');
    expect(outcomeLabel('refused')).toBe('Refused');
    expect(outcomeLabel('refused', true)).toBe('مرفوض');
  });
  it('maps outcome tones', () => {
    expect(outcomeTone('created')).toBe('success');
    expect(outcomeTone('failed')).toBe('danger');
    expect(outcomeTone('aborted')).toBe('warning');
    expect(outcomeTone('duplicate')).toBe('neutral');
  });
  it('detects Content-Length mismatch', () => {
    expect(hasLengthMismatch(100, 90)).toBe(true);
    expect(hasLengthMismatch(100, 100)).toBe(false);
    expect(hasLengthMismatch(null, 100)).toBe(false);
  });
  it('pretty prints JSON only when valid', () => {
    expect(prettyJsonString('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJsonString('{bad')).toBe('{bad');
    expect(prettyJsonString(null)).toBe('');
  });
  it('describes transport problems in words', () => {
    expect(transportWarnings(null)).toEqual([]);
    const w = transportWarnings({
      clientClosedBeforeResponse: true,
      lengthMismatch: { expected: 10, received: 5 },
      bodyParserError: { type: 'entity.parse.failed', message: 'Unexpected token' },
    });
    expect(w).toHaveLength(3);
    expect(w[0]).toContain('closed the connection');
    expect(w[1]).toContain('possible lost data');
    expect(w[2]).toContain('entity.parse.failed');
  });
  it('formats received time with seconds', () => {
    expect(formatReceivedAt('not a date')).toBe('not a date');
    expect(formatReceivedAt('2026-12-18T10:20:30')).toBe('2026-12-18 10:20:30');
  });
});

describe('D-167 the currency an order arrived with', () => {
  it('is shown as sent; an order that named none says so, in both languages', () => {
    expect(sentCurrencyLabel('SYP')).toBe('SYP');
    expect(sentCurrencyLabel('EUR', true)).toBe('EUR');
    expect(sentCurrencyLabel('none')).toBe('no currency');
    expect(sentCurrencyLabel('none', true)).toBe('بلا عملة');
    expect(sentCurrencyLabel(null)).toBeNull();
    expect(sentCurrencyLabel(undefined)).toBeNull();
  });
});
