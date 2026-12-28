import { useEffect, useMemo, useState } from 'react';
import { createApi } from '../../data';
import { evidenceBlob, type PacketChoices, type PacketSignature, type PacketPublicView, type PacketEvidence } from '../../data/consentPackets';
import { todayStamp } from '../../data/status';
import { downloadBlob } from '../../data/openFile';
import PacketForm from './PacketForm';
import { SIGNING_LINK_INCOMPLETE, SIGNING_LINK_OFFLINE, SIGNING_LINK_UNAVAILABLE } from '../../data/consentSigningLink';
import './consents.css';
/**
 * The account-free signing page. T499: it owns every `#/consent-sign…`
 * address (see consentSigningRoute), so a signer always lands here: on the
 * packet when the link is whole and live, or on a plain explanation when it
 * is cut short, expired, used, or replaced — never on the staff Sign in page.
 */
export default function PublicConsentSigning({ route }: {
    route: { token: string; complete: boolean };
}) {
    const { token, complete } = route;
    const api = useMemo(() => createApi(), []);
    const [packet, setPacket] = useState<PacketPublicView | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [receipt, setReceipt] = useState<PacketEvidence | null>(null);
    const [choices, setChoices] = useState<PacketChoices>({});
    const [signer, setSigner] = useState<PacketSignature>({ printedName: '', authority: 'Self', authorityOther: '', signature: '', witness: '', signedOn: todayStamp(), accepted: false });
    useEffect(() => {
        let live = true;
        const meta = document.createElement('meta');
        meta.name = 'referrer';
        meta.content = 'no-referrer';
        document.head.appendChild(meta);
        if (!complete) {
            // Do not spend a server round trip on a token that cannot match.
            setError(SIGNING_LINK_INCOMPLETE);
        }
        else {
            api.openConsentPacket(token).then(p => { if (live)
                setPacket(p); }).catch(e => { if (live)
                // fetch() rejects with a TypeError only when the network is down.
                setError(e instanceof TypeError ? SIGNING_LINK_OFFLINE : SIGNING_LINK_UNAVAILABLE); });
        }
        return () => { live = false; meta.remove(); };
    }, [api, token, complete]);
    return <main className="consents" style={{ maxWidth: 850, margin: '24px auto' }}><h1>ComplyRer consent signing</h1>
  {error && <p role="alert">{error}</p>}
  {receipt ? <><h2>Signed and filed</h2><p>Your choices and signed packet are recorded. This link is now closed.</p><button onClick={() => downloadBlob(receipt.name, evidenceBlob(receipt))}>Download your signed copy</button></> : packet ? <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try {
            setReceipt(await api.signConsentPacket(token, choices, signer));
            setPacket(null);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Could not sign.');
        }
        finally {
            setBusy(false);
        } }}>
   <PacketForm snapshot={packet.snapshot} choices={choices} signer={signer} onChoices={setChoices} onSigner={setSigner}/><button disabled={busy}>{busy ? 'Filing signed packet…' : 'Sign and submit packet'}</button>
  </form> : !error && <p role="status">Opening your packet…</p>}
 </main>;
}
