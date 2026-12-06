/**
 * The update banner (driven by /maintenance.json, written by the release commands) is on every
 * signed-in page of the client portal, right under the top bar, in the portal's language.
 * The banner itself is tested in frontend/src/components/maintenance-banner.unit.spec.tsx.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const layout = readFileSync(resolve(__dirname, '../components/PortalLayout.tsx'), 'utf8');

describe('client portal update banner', () => {
  it('C1 sits right under the top bar, outside the scrolling page', () => {
    expect(layout).toMatch(/<\/Topbar>\s*<MaintenanceBanner isArabic=\{isArabic\}/);
  });

  it('C2 comes from the shared design system', () => {
    expect(layout).toMatch(/import \{[^}]*\bMaintenanceBanner\b[^}]*\} from '@ds'/s);
  });
});
