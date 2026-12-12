// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  BUBBLE_SIZE,
  BUBBLE_SIZE_MOBILE,
  EDGE_MARGIN,
  bubbleSizeFor,
  PANEL_SIZE,
  canUseAssistant,
  clampPosition,
  defaultPosition,
  isTap,
  loadWidgetState,
  resolvePosition,
  saveWidgetState,
} from './assistant-widget';

const VP = { width: 1200, height: 800 };

beforeEach(() => window.localStorage.clear());

describe('widget position', () => {
  it('default corner flips with the language', () => {
    const en = defaultPosition(false, BUBBLE_SIZE, VP);
    const ar = defaultPosition(true, BUBBLE_SIZE, VP);
    expect(en.x).toBe(VP.width - BUBBLE_SIZE.width - EDGE_MARGIN);
    expect(ar.x).toBe(EDGE_MARGIN);
    expect(en.y).toBe(ar.y);
    expect(en.y).toBe(VP.height - BUBBLE_SIZE.height - EDGE_MARGIN);
  });

  it('restores the saved position (per user) and mode', () => {
    saveWidgetState({ mode: 'open', position: { x: 100, y: 120 } }, 'u1');
    expect(loadWidgetState('u1')).toEqual({ mode: 'open', position: { x: 100, y: 120 } });
    expect(loadWidgetState('u2')).toEqual({ mode: 'minimized', position: null });
    expect(resolvePosition({ x: 100, y: 120 }, false, PANEL_SIZE, VP)).toEqual({ x: 100, y: 120 });
  });

  it('ignores a corrupt saved value', () => {
    window.localStorage.setItem('assistant-widget:u1', '{nope');
    expect(loadWidgetState('u1').mode).toBe('minimized');
  });

  it('clamps the position to the viewport, also after the window shrinks', () => {
    expect(clampPosition({ x: -50, y: -50 }, BUBBLE_SIZE, VP)).toEqual({ x: EDGE_MARGIN, y: EDGE_MARGIN });
    const p = clampPosition({ x: 5000, y: 5000 }, BUBBLE_SIZE, VP);
    expect(p.x + BUBBLE_SIZE.width).toBeLessThanOrEqual(VP.width);
    expect(p.y + BUBBLE_SIZE.height).toBeLessThanOrEqual(VP.height);
    const small = { width: 400, height: 500 };
    const panel = { width: 360, height: 440 };
    const r = resolvePosition({ x: 900, y: 700 }, false, panel, small);
    expect(r.x + panel.width).toBeLessThanOrEqual(small.width);
    expect(r.y + panel.height).toBeLessThanOrEqual(small.height);
  });
});

describe('who sees the widget', () => {
  it('allows only super_admin', () => {
    expect(canUseAssistant('super_admin')).toBe(true);
    for (const r of ['wh_manager', 'finance', 'inventory_controller', 'viewer', 'wh_operator', 'oms_readonly', 'wms_readonly', '', null, undefined]) {
      expect(canUseAssistant(r as string | null | undefined)).toBe(false);
    }
  });
});

describe('tap versus drag', () => {
  it('a press that barely moves is a tap; a real move is not', () => {
    expect(isTap({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(true);
    expect(isTap({ x: 10, y: 10 }, { x: 10, y: 60 })).toBe(false);
  });
});

describe('bubble size on phones (client report 2026-12-11: the 56px bubble covered cards and the pager)', () => {
  it('a phone-width screen (≤ 767px) gets the smaller 44px bubble', () => {
    expect(BUBBLE_SIZE_MOBILE).toEqual({ width: 44, height: 44 });
    expect(bubbleSizeFor({ width: 360, height: 800 })).toEqual(BUBBLE_SIZE_MOBILE);
    expect(bubbleSizeFor({ width: 767, height: 1024 })).toEqual(BUBBLE_SIZE_MOBILE);
  });

  it('tablets and desktops keep the 56px bubble', () => {
    expect(bubbleSizeFor({ width: 768, height: 1024 })).toEqual(BUBBLE_SIZE);
    expect(bubbleSizeFor(VP)).toEqual(BUBBLE_SIZE);
  });

  it('the smaller bubble still stays inside a phone screen at the default corner', () => {
    const phone = { width: 360, height: 800 };
    const p = defaultPosition(true, bubbleSizeFor(phone), phone);
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y + BUBBLE_SIZE_MOBILE.height + EDGE_MARGIN).toBe(phone.height);
  });
});
