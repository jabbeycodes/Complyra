import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { jsPDF } from 'npm:jspdf@4.2.1';
import { validatePacketSubmission, type PacketSnapshot, type PacketSignature } from '../_shared/consentPacketContent.ts';
import { drawConsentPacket } from '../_shared/consentPacketPdf.ts';
import { agencyLogoDataUrl } from '../_shared/agencyLogo.ts';
import { PACKET_PAGE } from '../_shared/packetLayout.ts';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type, apikey', 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers }); }
// The packet id comes from the verified token, never from the caller. Any
// failure leaves the name-only header: a signature never fails over branding.
// deno-lint-ignore no-explicit-any
async function packetLogo(db: any, packetId: string): Promise<string | null> {
    try {
        const { data: row } = await db.from('consent_packets').select('agency_id').eq('id', packetId).single();
        const { data: branding } = await db.from('agency_branding').select('logo_path').eq('agency_id', row.agency_id).maybeSingle();
        if (!branding?.logo_path) return null;
        const { data: file } = await db.storage.from('agency-assets').download(branding.logo_path);
        return file ? agencyLogoDataUrl(new Uint8Array(await file.arrayBuffer())) : null;
    }
    catch {
        return null;
    }
}
Deno.serve(async (request) => {
    if (request.method === 'OPTIONS')
        return new Response(null, { headers });
    if (request.method !== 'POST')
        return json({ error: 'Unavailable signing request.' }, 405);
    try {
        const body = await request.text();
        if (body.length > 20000)
            return json({ error: 'Signing request is too large.' }, 413);
        const input = JSON.parse(body);
        if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token) || !['open', 'sign'].includes(input.action))
            return json({ error: 'Signing link is unavailable or expired.' }, 400);
        const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        const { data: packet, error } = await db.rpc('read_consent_packet_token', { p_token: input.token, p_open: input.action === 'open' });
        if (error || !packet)
            return json({ error: 'Signing link is unavailable or expired.' }, 410);
        if (input.action === 'open')
            return json(packet);
        const raw = input.signer ?? {};
        const signer: PacketSignature = { printedName: raw.printedName, authority: raw.authority, authorityOther: raw.authorityOther ?? '', signature: raw.signature, witness: raw.witness, signedOn: raw.signedOn, accepted: raw.accepted === true };
        validatePacketSubmission(input.choices, signer, packet.snapshot as PacketSnapshot, 'link');
        const draw = (logoDataUrl: string | null) => {
            const pdf = new jsPDF(PACKET_PAGE);
            drawConsentPacket(pdf, packet.snapshot as PacketSnapshot, input.choices, signer, { logoDataUrl });
            return pdf.output('datauristring').split(',')[1];
        };
        const logo = await packetLogo(db, packet.id);
        let base64 = draw(logo);
        // The database refuses evidence over 4 MB; drop the logo before losing a signature.
        if (logo && base64.length > 5_000_000) base64 = draw(null);
        const evidence = { name: 'Signed consent packet.pdf', mime: 'application/pdf', base64 };
        const { error: completeError } = await db.rpc('complete_consent_packet_token', { p_token: input.token, p_choices: input.choices, p_signer: signer, p_evidence: evidence });
        if (completeError)
            return json({ error: 'Packet could not be filed. The link may have expired or already been used. Check all choices and signing details.' }, 409);
        return json(evidence);
    }
    catch {
        return json({ error: 'Check every choice, signer name, authority, witness, date, and signature.' }, 400);
    }
});
