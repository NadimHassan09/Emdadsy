// @vitest-environment jsdom
/**
 * Side sheet focus: the sheet focuses its first field once, when it opens. A page that re-renders while
 * the sheet is open (cycle count redraws every second for its clock) must not pull focus back there.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Sheet } from '@ds5';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Sheet focus', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const render = () =>
    act(() => {
      root.render(
        // onClose is a new function on every render, as pages write it.
        <Sheet open title="Filters" onClose={() => undefined}>
          <input id="first" />
          <input id="second" />
        </Sheet>,
      );
    });

  it('keeps the field the user picked when the page re-renders', () => {
    render();
    expect(document.activeElement?.id).toBe('first');
    document.getElementById('second')!.focus();
    render();
    expect(document.activeElement?.id).toBe('second');
  });
});
