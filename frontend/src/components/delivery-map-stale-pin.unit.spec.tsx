// @vitest-environment jsdom
/**
 * Owner 2026-12-12 (map glitch): when the form removes the saved pin, the map drops its own copy too.
 * Before, the old pin stayed (off screen) with "Pin placed — press Confirm", and Confirm could fill the
 * old address back in.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TileLayer: () => null,
  Circle: () => null,
  Marker: () => <div data-testid="map-pin" />,
  useMap: () => ({ fitBounds: () => undefined, setView: () => undefined, flyTo: () => undefined, getZoom: () => 7 }),
  useMapEvents: () => null,
}));
vi.mock('../api/shipping', () => ({
  ShippingApi: {
    getAreaBoundary: async () => null,
    resolveAddressFromPin: async () => null,
  },
}));

import { DeliveryLocationMap } from './DeliveryLocationMap';

afterEach(cleanup);

function map(lat: string, lng: string) {
  return (
    <DeliveryLocationMap
      lat={lat}
      lng={lng}
      onChange={() => undefined}
      onAddressResolved={() => undefined}
      onRemovePin={() => undefined}
      governorate="الحسكة"
      city="الحسكة"
      neighborhood="16 تشرين"
      street=""
    />
  );
}

describe('DeliveryLocationMap stale pin', () => {
  it('drops the pin when the form clears the saved coordinates', () => {
    const view = render(map('35.73', '37.04'));
    expect(screen.getByTestId('map-pin')).toBeInTheDocument();
    expect(screen.getByText(/Pin placed/)).toBeInTheDocument();

    view.rerender(map('', ''));
    expect(screen.queryByTestId('map-pin')).toBeNull();
    expect(screen.queryByText(/Pin placed/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });
});
