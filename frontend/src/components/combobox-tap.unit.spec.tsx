// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Combobox } from './Combobox';

beforeAll(() => {
  // jsdom may lack PointerEvent; MouseEvent carries clientX/clientY which is all we need.
  if (typeof (window as unknown as { PointerEvent?: unknown }).PointerEvent === 'undefined') {
    (window as unknown as { PointerEvent: unknown }).PointerEvent = class extends MouseEvent {};
  }
});
afterEach(cleanup);

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
];

function open(onChange = vi.fn()) {
  render(<Combobox value="" onChange={onChange} options={OPTIONS} dropdownInFlow />);
  const input = screen.getByRole('textbox');
  fireEvent.focus(input);
  return { onChange, input, beta: screen.getByText('Beta').closest('li') as HTMLElement };
}

describe('Combobox tap-to-pick', () => {
  it('a tap (down + up in place) picks the option', () => {
    const { onChange, beta } = open();
    fireEvent.pointerDown(beta, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(beta, { clientX: 12, clientY: 11 });
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('pointer-down alone does not pick', () => {
    const { onChange, beta } = open();
    fireEvent.pointerDown(beta, { clientX: 10, clientY: 10 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a moved pointer (scroll gesture) does not pick', () => {
    const { onChange, beta } = open();
    fireEvent.pointerDown(beta, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(beta, { clientX: 10, clientY: 60 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a list that scrolled between down and up does not pick', () => {
    const { onChange, beta } = open();
    const list = beta.parentElement as HTMLElement;
    fireEvent.pointerDown(beta, { clientX: 10, clientY: 10 });
    list.scrollTop = 40;
    fireEvent.pointerUp(beta, { clientX: 10, clientY: 10 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a cancelled pointer (browser took over for scrolling) does not pick', () => {
    const { onChange, beta } = open();
    fireEvent.pointerDown(beta, { clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(beta);
    fireEvent.pointerUp(beta, { clientX: 10, clientY: 10 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('the keyboard still picks (ArrowDown + Enter)', () => {
    const { onChange, input } = open();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
