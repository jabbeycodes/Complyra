import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildConsentPacketPdf } from './consentPacketPdf';
import { agencyLogoDataUrl, EDGE_LOGO_MAX_BYTES } from '../../supabase/functions/_shared/agencyLogo';
import { EVERGREEN_DEMO_LOGO_PNG, evergreenDemoLogoBytes, evergreenDemoLogoDataUrl } from '../data/branding';
import * as P from '../data/consentPackets';

const snapshot = { individualName: 'Harper Soto', agencyName: 'Evergreen Care', signerName: 'Luis Soto', effectiveOn: '2026-12-02', reviewOn: '2027-12-02', copyVersion: P.PACKET_COPY_VERSION, items: P.PACKET_ITEMS, healthScope: P.HEALTH_SCOPE, sections: P.PACKET_SECTIONS } as P.PacketSnapshot;
const draws = (logoDataUrl: string | null) => (buildConsentPacketPdf(snapshot, null, null, { logoDataUrl }) as unknown as { internal: { pages: string[][] } }).internal.pages.slice(1).map(p => p.join('\n').match(/ Do\b/g)?.length ?? 0);

test('the agency logo is on every packet page', () => {
  assert.deepEqual(draws(evergreenDemoLogoDataUrl()), Array(6).fill(2));
  assert.deepEqual(draws(null), Array(6).fill(1));
  assert.deepEqual(draws('data:image/png;base64,bad'), Array(6).fill(1));
});
test('the signing function embeds only a logo it can safely draw', () => {
  assert.equal(agencyLogoDataUrl(evergreenDemoLogoBytes()), `data:image/png;base64,${EVERGREEN_DEMO_LOGO_PNG}`);
  assert.equal(agencyLogoDataUrl(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  const huge = evergreenDemoLogoBytes().slice();
  new DataView(huge.buffer).setUint32(16, 100_000);
  assert.equal(agencyLogoDataUrl(huge), null);
  assert.equal(agencyLogoDataUrl(new Uint8Array(EDGE_LOGO_MAX_BYTES + 1).fill(0xff)), null);
});
test('the signed copy from the secure link is drawn with the agency logo', () => {
  assert.match(readFileSync('supabase/functions/consent-signing/index.ts', 'utf8'), /let base64 = draw\(logo\)/);
});
