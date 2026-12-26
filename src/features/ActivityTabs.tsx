/**
 * Activity page: the log everyone already has, and for administrators and
 * auditors a second list, "Chart views": who opened whose chart, and when.
 */
import { useCallback, type ReactNode } from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { useData } from "../data/DataProvider";
import { CHART_VIEW_WINDOW_MINUTES, canReadChartViews, chartViewActivity } from "../data/chartViews";
import type { Activity } from "../domain";
import { ActivityLog } from "./ActivityLog";

const NONE: Activity[] = [];
const tabClass = ({ selected }: { selected: boolean }) => (selected ? "selected" : "");

export default function ActivityTabs({ children }: { children: ReactNode }) {
  const { api, session } = useData();
  const read = useCallback(
    async (text?: string) => (await api.listChartViews!(session!, text)).map(chartViewActivity),
    [api, session],
  );
  const load = useCallback(() => read(), [read]);

  if (!session || !api.listChartViews || !canReadChartViews(session)) return <>{children}</>;
  return (
    <Tabs defaultValue="all">
      <TabsList className="tabs activity-tabs" aria-label="Activity lists">
        <TabsTab value="all" className={tabClass}>All activity</TabsTab>
        <TabsTab value="views" className={tabClass}>Chart views</TabsTab>
      </TabsList>
      <TabsPanel value="all">{children}</TabsPanel>
      <TabsPanel value="views">
        <ActivityLog
          activity={NONE}
          load={load}
          search={read}
          searchLabel="Search chart views"
          searchHint="Search by staff or person name"
          emptyText="When someone opens a person's chart, it shows here."
          loadError="Could not load chart views. Try again in a moment."
        />
        <p className="quiet-note">
          Shows who opened a chart and when. Opening the same chart again within{" "}
          {CHART_VIEW_WINDOW_MINUTES} minutes is not listed twice. Only administrators and
          auditors can see this list.
        </p>
      </TabsPanel>
    </Tabs>
  );
}
