import type { ReactNode } from "react";

export type BinderCheck = { key: string; label: string; satisfied: boolean };

export default function BinderChecklist<T extends BinderCheck>({
  items,
  renderStatus,
}: {
  items: T[];
  renderStatus: (item: T) => ReactNode;
}) {
  return <ul>
    {items.map((item) => <li key={item.key}>
      <strong>{item.label}</strong>
      {renderStatus(item)}
    </li>)}
  </ul>;
}
