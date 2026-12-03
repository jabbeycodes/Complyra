import type { ConsentType } from '../../data/consents';

/** The agency's consent-type list (program managers, agency-wide). */
export function ConsentTypesForm({ value, onChange, busy, onSave, onCancel }: {
    value: ConsentType[];
    onChange: (next: ConsentType[]) => void;
    busy: boolean;
    onSave: () => void;
    onCancel: () => void;
}) {
    const set = (i: number, patch: Partial<ConsentType>) => onChange(value.map((x, j) => j === i ? { ...x, ...patch } : x));
    return <form className="cw-types" onSubmit={e => { e.preventDefault(); onSave(); }}>
      <p>These apply to every Individual in the agency. Required types count toward compliance; medication types drive the MAR warning.</p>
      <table>
        <thead><tr><th scope="col">Label</th><th scope="col">Required</th><th scope="col">Medication</th></tr></thead>
        <tbody>{value.map((t, i) => <tr key={t.id}>
          <td><label><span className="sr-only">Label for {t.id}</span><input required value={t.label} onChange={e => set(i, { label: e.target.value })} /></label></td>
          <td><input type="checkbox" aria-label={`${t.label || t.id} required for each Individual`} checked={t.required} onChange={e => set(i, { required: e.target.checked })} /></td>
          <td><input type="checkbox" aria-label={`${t.label || t.id} is a medication consent`} checked={t.medication} disabled={t.id === 'medication'} onChange={e => set(i, { medication: e.target.checked })} /></td>
        </tr>)}</tbody>
      </table>
      <div className="cw-form-actions">
        <button type="button" className="button ghost" onClick={() => onChange([...value, { id: `custom_${crypto.randomUUID().slice(0, 8)}`, label: '', required: false, medication: false }])}>Add type</button>
        <span className="cw-spacer" />
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button className="button primary" disabled={busy}>Save agency types</button>
      </div>
    </form>;
}
