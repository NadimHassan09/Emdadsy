import { describe, expect, it } from 'vitest';

import { cleanAssistantText, parseAssistantText } from './assistant-text';

describe('cleanAssistantText', () => {
  it('removes heading marks', () => {
    expect(cleanAssistantText('### Title\nbody')).toBe('Title\nbody');
  });
  it('removes bold, underline emphasis and backticks', () => {
    expect(cleanAssistantText('a **b** __c__ `d`')).toBe('a b c d');
  });
  it('turns table rows into lines and drops separators', () => {
    const t = '| Name | Total |\n|---|---|\n| A | 5 USD |';
    expect(cleanAssistantText(t)).toBe('Name · Total\nA · 5 USD');
  });
  it('handles Arabic', () => {
    expect(cleanAssistantText('## **الطلبات**\n| الاسم | المبلغ |\n| :--- | ---: |\n| أ | 5 |')).toBe(
      'الطلبات\nالاسم · المبلغ\nأ · 5',
    );
  });
  it('keeps HTML as text', () => {
    expect(cleanAssistantText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('parseAssistantText', () => {
  it('groups list lines and keeps other lines', () => {
    expect(parseAssistantText('Intro\n- one\n* two\nEnd')).toEqual([
      { kind: 'text', text: 'Intro' },
      { kind: 'list', items: ['one', 'two'] },
      { kind: 'text', text: 'End' },
    ]);
  });
});
