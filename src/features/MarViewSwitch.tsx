import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";

export type MarView = "day" | "month";

/** Day pass ↔ month grid switch shared by the chart MAR card. */
export function MarViewSwitch({
  value,
  onChange,
}: {
  value: MarView;
  onChange: (next: MarView) => void;
}) {
  return (
    <ToggleGroup
      className="mar-view-switch"
      aria-label="MAR view"
      deselectable={false}
      value={[value]}
      onValueChange={(next) => next[0] && onChange(next[0] as MarView)}
    >
      <Toggle value="day">Day</Toggle>
      <Toggle value="month">Month</Toggle>
    </ToggleGroup>
  );
}
