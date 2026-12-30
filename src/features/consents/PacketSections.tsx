import { plainText } from "../../data/plainText";
import { AUTHORITY_OPTIONS, emptyDecisionSignature, emptyReceiptSignature, isReceipt, lateReceiptNote, paperSigner, type DecisionSignature, type DisplaySigner, type PacketChoices, type PacketSection, type PacketSignature, type PacketSnapshot, type ReceiptSignature } from '../../data/consentPackets';
import { todayStamp } from '../../data/status';
import PacketItem from './PacketItem';
import './packetSections.css';

/** A blank paper record for a packet: one signature per section, or one for an older packet. */
export function blankPaperSigner(snapshot: PacketSnapshot): PacketSignature {
    const today = todayStamp();
    return snapshot.sections
        ? paperSigner(Object.fromEntries(snapshot.sections.map(s => [s.key, s.kind === 'receipt' ? emptyReceiptSignature(snapshot.individualName, today) : emptyDecisionSignature(today)])))
        : { printedName: '', authority: 'Self', authorityOther: '', signature: '', witness: '', signedOn: today, accepted: false };
}

/** Records each section of a signed paper packet against the returned copy. */
export default function PacketSections({ snapshot, sections, choices, signer, onChoices, onSigner }: {
    snapshot: PacketSnapshot;
    sections: readonly PacketSection[];
    choices: PacketChoices;
    signer: PacketSignature;
    onChoices: (c: PacketChoices) => void;
    onSigner: (s: PacketSignature) => void;
}) {
    const all = signer.sections ?? blankPaperSigner(snapshot).sections!;
    const set = (key: string, value: DecisionSignature | ReceiptSignature) => onSigner(paperSigner({ ...all, [key]: value }));
    const decisions = sections.filter(s => s.kind === 'decisions');
    return <>{sections.map((section, index) => {
        const own = all[section.key];
        // Any correction needs a fresh look at the page.
        const edit = (patch: Partial<DecisionSignature & ReceiptSignature>) => set(section.key, { ...own, checked: false, ...patch } as DecisionSignature);
        const before = decisions[decisions.indexOf(section) - 1];
        const prior = before && all[before.key];
        return <fieldset key={section.key} className="packet-section"><legend>{index + 1}. {section.title}</legend>
            {section.text && <p>{section.text}</p>}
            {section.itemKeys.map(key => <PacketItem key={key} hideLabel={snapshot.items.find(i => i.key === key)!.label === section.title} item={snapshot.items.find(i => i.key === key)!} healthScope={snapshot.healthScope} value={choices[key] ?? ''} onChange={v => { onChoices({ ...choices, [key]: v }); if (own.checked) edit({}); }}/>)}
            {isReceipt(own) ? <>
                <label>Individual’s printed name<input required maxLength={500} value={own.printedName} onChange={e => edit({ printedName: e.target.value })}/></label>
                <label>Did the Individual sign?<select value={own.outcome} onChange={e => edit(e.target.value === 'unable' ? { outcome: 'unable', signature: '' } : { outcome: 'signed', reason: '', witness: '' })}><option value="signed">Yes, signed</option><option value="unable">No, unable to sign</option></select></label>
                {own.outcome === 'signed'
                    ? <label>Signature name shown on paper<input required maxLength={500} value={own.signature} onChange={e => edit({ signature: e.target.value })}/></label>
                    : <><label>Reason unable to sign<input required maxLength={500} value={own.reason} onChange={e => edit({ reason: e.target.value })}/></label>
                        <label>Witness name<input required maxLength={500} value={own.witness} onChange={e => edit({ witness: e.target.value })}/></label></>}
                <label>Rights reviewed by<input required maxLength={500} value={own.reviewedBy} onChange={e => edit({ reviewedBy: e.target.value })}/></label>
            </> : <>
                {prior && !isReceipt(prior) && prior.printedName && <button type="button" onClick={() => edit({ ...prior, checked: false })}>Same signer as section {sections.indexOf(before) + 1}</button>}
                <label>Printed signer name<input required maxLength={500} value={own.printedName} onChange={e => edit({ printedName: e.target.value })}/></label>
                <label>Legal authority<select value={own.authority} onChange={e => edit({ authority: e.target.value, authorityOther: '' })}>{AUTHORITY_OPTIONS.map(a => <option key={a}>{a}</option>)}</select></label>
                {own.authority === 'Other' && <label>Specify legal authority<input required maxLength={500} value={own.authorityOther} onChange={e => edit({ authorityOther: e.target.value })}/></label>}
                <label>Signature name shown on paper<input required maxLength={500} value={own.signature} onChange={e => edit({ signature: e.target.value })}/></label>
                <label>Witness name<input required maxLength={500} value={own.witness} onChange={e => edit({ witness: e.target.value })}/></label>
            </>}
            <label>Signature date<input type="date" required max={todayStamp()} value={own.signedOn} onChange={e => edit({ signedOn: e.target.value })}/></label>
            <label className="packet-check"><input type="checkbox" required checked={own.checked} onChange={e => set(section.key, { ...own, checked: e.target.checked })}/>I checked this section’s signature, date and answers on the signed copy.</label>
        </fieldset>;
    })}</>;
}

/** Who signed a filed packet, one line per section where sections were signed separately. */
export function PacketSigners({ snapshot, signer }: { snapshot: PacketSnapshot; signer: DisplaySigner }) {
    if (!snapshot.sections)
        return <p>Signed by {plainText(signer.printedName ?? "")}; authority {signer.authority} {signer.authorityOther}; witness {plainText(signer.witness ?? "")}; date {signer.signedOn}.</p>;
    return <ul className="packet-signers">{snapshot.sections.map(section => {
        const own = signer.sections?.[section.key];
        if (section.kind === 'receipt') {
            return <li key={section.key}><strong>{section.title}:</strong> {!isReceipt(own)
                ? 'not collected through the secure link'
                : own.outcome === 'unable'
                    ? `unable to sign (${own.reason}); witness ${plainText(own.witness ?? "")}; reviewed by ${plainText(own.reviewedBy ?? "")}; ${own.signedOn}`
                    : `signed by ${plainText(own.printedName ?? "")}; reviewed by ${plainText(own.reviewedBy ?? "")}; ${own.signedOn}`}{signer.lateReceipt && <span className="packet-late-note">{plainText(lateReceiptNote(signer.lateReceipt))}</span>}</li>;
        }
        const s = own && !isReceipt(own) ? own : signer;
        return <li key={section.key}><strong>{section.title}:</strong> signed by {plainText(s.printedName ?? "")}; {s.authority === 'Other' ? s.authorityOther : s.authority}; witness {plainText(s.witness ?? "")}; {s.signedOn}</li>;
    })}</ul>;
}
