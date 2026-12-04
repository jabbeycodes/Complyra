import type { PacketSnapshot } from '../../data/consentPackets';
/** One packet question: its frozen wording and the recorded answer. */
export default function PacketItem({ item, healthScope, value, onChange, hideLabel = false }: {
    item: PacketSnapshot['items'][number];
    healthScope: readonly string[];
    value: string;
    onChange: (value: string) => void;
    /** The section heading already says it. */
    hideLabel?: boolean;
}) {
    const options = item.key === 'media' ? [['full', 'Full permission'], ['group', 'Group photographs only'], ['none', 'No permission']] : [['yes', 'Yes'], ['no', 'No']];
    return <fieldset><legend className={hideLabel ? 'sr-only' : undefined}>{item.label}</legend><p>{item.text}</p>{item.key === 'information' && <ul>{healthScope.map(scope => <li key={scope}>{scope}</li>)}</ul>}
   <label>Recorded choice<select required value={value} onChange={e => onChange(e.target.value)}><option value="">Choose</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  </fieldset>;
}
