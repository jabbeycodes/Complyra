import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { personLabel } from "../../components/personLabel";
import {
  Car,
  ClipboardList,
  Flame,
  HeartPulse,
  PiggyBank,
  TriangleAlert,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { formatDate } from "../../components";
import { AppSelect } from "../../components/AppSelect";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  HOUSE_CARD_CATEGORY_LABELS,
  buildHouseCardLedger,
  categoryNeedsIndividual,
  formatCents,
  type HouseCardCategory,
  type HouseCardEntryDraft,
  type HouseCardEntryView,
} from "../../data/houseCard";
import {
  computePersonalBalanceCents,
  type PersonalSpendingEntryDraft,
  type PersonalSpendingEntryView,
} from "../../data/personalSpending";
import {
  AMOUNT_EATEN_OPTIONS,
  MEAL_SLOTS,
  amountEatenLabel,
  mealSlotLabel,
  type AmountEaten,
  type MealSlot,
  type MenuEntryView,
} from "../../data/menuRecords";
import {
  DRILL_LABELS,
  drillComplete,
  type EmergencyDrill,
} from "../../data/monthlyChecks";
import { validateTripInput } from "../../data/mileage";
import type { MileageTripView } from "../../data/types";
import type { GerReport } from "../../data/ger";
import type { HealthTrackEntry } from "../../data/healthTrack";
import type {
  IspProgramView,
  ShiftNoteView,
} from "../../data/shiftNotes";
import {
  centralNowHhmm,
  centralTodayIso,
  formatCentralTime,
  formatIsoDay,
} from "./mar";
import {
  drillMonthStatus,
  drillRowStatus,
  fieldLogAccess,
  gerMonthStatus,
  healthTodayStatus,
  houseCardStatus,
  houseCardTileStatus,
  menuTodayStatus,
  mileageMonthStatus,
  monthKeyOf,
  personDayEntries,
  personalSpendingTileStatus,
  shiftNotesTodayStatus,
  type FieldLogDomain,
} from "./fieldLogs";
import MobilePeopleList from "./MobilePeopleList";
import MobileSheet from "./MobileSheet";
import { PersonHeader } from "./MobileMar";
import MobileGerLog from "./MobileGerLog";
import MobileHealth from "./MobileHealth";
import MobileIsp from "./MobileIsp";
import { keepOpenRecord, openRecordOn } from "./openRecord";
import MoneyEntrySheet, { HOUSE_CATEGORY_ICONS } from "./MoneyEntrySheet";
import { houseSheetToDraft } from "./MobileHouseCard";
import { personalSheetToDraft } from "./MobilePersonalSpending";
import {
  blankMoneyValues,
  houseEntryDetail,
  houseEntryTitle,
  houseSignedAmount,
  houseTodayRows,
  houseTodayTotals,
  orderCategoriesByUse,
  personalEntryDetail,
  personalEntryTitle,
  personalRecentRows,
  personalSignedAmount,
  spendingChooserBalanceCents,
  spendingEntriesFor,
  type MoneySheetValues,
  type SpendingEntriesByPerson,
} from "./money";
import type { WorkspaceIndividual } from "./types";
import type { ChartPerson } from "../../navigation/routes";

/**
 * Mobile Quick log — one door for the field logs that used to live only
 * on desktop surfaces: shift notes, health trackers, menu records,
 * mileage, drills, and incident (GER) reports — plus the two
 * expenditure trackers, the house card and personal spending. Every
 * flow writes through the SAME API methods and validation the desktop
 * surface uses, so a record logged on a phone is the record the
 * desktop shows. The chooser is a tile grid in the home grid's tile
 * language; it hides any domain the role cannot use (the gates are
 * the desktop gates — fieldLogs.ts), and each tile carries a factual
 * status line for the current home. Shift notes lead the grid: the
 * flow is the ISP Data surface itself (MobileIsp) mounted as a
 * sub-flow, because in ComplyRer's model a shift note IS an ISP data
 * entry — one record, one implementation behind both doors. Health
 * is likewise the Health home itself (MobileHealth) mounted as a
 * sub-flow; the money flows open the SAME shared entry sheet
 * (MoneyEntrySheet) the mobile money views use, with the same draft
 * mapping (houseSheetToDraft / personalSheetToDraft).
 */
const DOMAIN_META: {
  id: FieldLogDomain;
  label: string;
  /** Small label under the name (only where a second name is in use). */
  tag?: string;
  icon: LucideIcon;
}[] = [
  {
    id: "shiftnotes",
    label: "Shift notes",
    tag: "ISP data",
    icon: ClipboardList,
  },
  {
    id: "health",
    label: "Health",
    icon: HeartPulse,
  },
  {
    id: "menu",
    label: "Menu record",
    icon: UtensilsCrossed,
  },
  {
    id: "mileage",
    label: "Mileage",
    icon: Car,
  },
  {
    id: "drills",
    label: "Drill",
    icon: Flame,
  },
  {
    id: "ger",
    label: "Incident report",
    icon: TriangleAlert,
  },
  {
    id: "housecard",
    label: "House card",
    icon: Wallet,
  },
  {
    id: "spending",
    label: "Personal spending",
    icon: PiggyBank,
  },
];

export default function MobileQuickLog({
  api,
  session,
  siteId,
  siteName,
  site,
  people,
  drills,
  onOpenChart,
  onOpenMedications,
  onOpenHouseCard,
  onOpenSpending,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  siteName: string;
  site?: ComponentProps<typeof MobileIsp>["site"];
  people: WorkspaceIndividual[];
  /** The current home's scheduled drill rows (workspace monthly data). */
  drills: EmergencyDrill[];
  onOpenChart: (person: ChartPerson, sectionId?: string) => void;
  /** The Health flow's Medications row deep-links to the MAR. */
  onOpenMedications: () => void;
  /** The full mobile House Card view (Today / This month / print). */
  onOpenHouseCard: () => void;
  /** The full mobile Personal Spending view for one Individual. */
  onOpenSpending: (person: WorkspaceIndividual) => void;
}) {
  const todayIso = centralTodayIso();
  const monthKey = monthKeyOf(todayIso);
  const access = useMemo(
    () => fieldLogAccess(session.roleKey, session.permissions),
    [session],
  );
  const [screen, setScreen] = useState<"chooser" | FieldLogDomain>(() =>
    openRecordOn("openEventReport", "quicklog")
      ? "ger"
      : openRecordOn("openShiftNote", "quicklog")
        ? "shiftnotes"
        : "chooser",
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [ispPrograms, setIspPrograms] = useState<IspProgramView[]>([]);
  const [ispNotes, setIspNotes] = useState<ShiftNoteView[]>([]);
  const [notesFormActive, setNotesFormActive] = useState(false);
  const [menuEntries, setMenuEntries] = useState<MenuEntryView[]>([]);
  const [healthEntries, setHealthEntries] = useState<HealthTrackEntry[]>([]);
  const [trips, setTrips] = useState<MileageTripView[]>([]);
  const [reports, setReports] = useState<GerReport[]>([]);
  // Money ledgers start as null = "not loaded yet", never as an empty
  // ledger: an empty array is a factual $0.00 / "No Individuals" claim,
  // and the tiles stated exactly that while the pages showed real
  // figures (simulation batch 15).
  const [houseEntries, setHouseEntries] = useState<HouseCardEntryView[] | null>(
    null,
  );
  const [spendingEntries, setSpendingEntries] = useState<
    { personId: string; entries: PersonalSpendingEntryView[] }[] | null
  >(null);
  const [drillRows, setDrillRows] = useState<EmergencyDrill[]>(drills);
  const [statusError, setStatusError] = useState("");

  // Chooser statuses, reloaded on entry and after every save (a save
  // bumps refreshKey via onLogged) — no polling.
  // Each domain loads behind its own guard: one domain's failure must
  // not starve the rest (the old single try/catch aborted every later
  // domain, which is how the money tiles stayed stuck on fabricated
  // figures for a whole session). Failures still surface in the banner.
  const loadStatuses = useCallback(async () => {
    let firstError = "";
    const guard = async (load: () => Promise<void>) => {
      try {
        await load();
      } catch (err) {
        if (!firstError) {
          firstError =
            err instanceof Error
              ? err.message
              : "Could not load today's status.";
        }
      }
    };
    if (access.notesView) {
      await guard(async () => {
        const perPerson = await Promise.all(
          people.map((person) => api.getIspData(person.id)),
        );
        setIspPrograms(perPerson.flatMap((data) => data.programs));
        setIspNotes(perPerson.flatMap((data) => data.notes));
      });
    }
    if (access.menu) {
      await guard(async () => {
        const perPerson = await Promise.all(
          people.map((person) =>
            api.getMenuEntries(person.id, todayIso, todayIso),
          ),
        );
        setMenuEntries(perPerson.flat());
      });
    }
    if (access.healthView) {
      await guard(async () => {
        const perPerson = await Promise.all(
          people.map((person) =>
            api.listHealthTrackEntries({ individualId: person.id }),
          ),
        );
        setHealthEntries(perPerson.flat());
      });
    }
    if (access.mileage) {
      await guard(async () => {
        setTrips(await api.listMileageTrips(siteId, monthKey));
      });
    }
    if (access.gerView) {
      await guard(async () => {
        setReports(await api.listGerReports({ siteId }));
      });
    }
    if (access.houseCardView) {
      await guard(async () => {
        setHouseEntries(await api.listHouseCardEntries(siteId));
      });
    }
    if (access.spendingView) {
      await guard(async () => {
        const perPerson = await Promise.all(
          people.map(async (person) => ({
            personId: person.id,
            entries: await api.listPersonalSpendingEntries(person.id),
          })),
        );
        setSpendingEntries(perPerson);
      });
    }
    setStatusError(firstError);
  }, [api, access, people, siteId, todayIso, monthKey]);

  useEffect(() => {
    void loadStatuses();
  }, [loadStatuses, refreshKey]);

  const onLogged = useCallback(() => setRefreshKey((key) => key + 1), []);

  const statusFor = (domain: FieldLogDomain): string => {
    switch (domain) {
      case "shiftnotes":
        return shiftNotesTodayStatus(people, ispPrograms, ispNotes, todayIso)
          .text;
      case "health":
        return healthTodayStatus(healthEntries, todayIso).text;
      case "menu":
        return menuTodayStatus(menuEntries, todayIso).text;
      case "mileage":
        return mileageMonthStatus(trips, monthKey).text;
      case "drills":
        return drillMonthStatus(drillRows, monthKey).text;
      case "ger":
        return access.gerView
          ? gerMonthStatus(reports, monthKey).text
          : "File a new report";
      case "housecard":
        return houseCardTileStatus(houseEntries).text;
      case "spending":
        return personalSpendingTileStatus(
          spendingEntries?.map((row) => row.entries) ?? null,
        ).text;
    }
  };

  const domainVisible = (domain: FieldLogDomain): boolean => {
    switch (domain) {
      case "shiftnotes":
        // The flow opens on the person picker — without a person at
        // this home there is no note to write or read.
        return access.notesView && people.length > 0;
      case "health":
        return access.healthView;
      case "menu":
        return access.menu;
      case "mileage":
        return access.mileage;
      case "drills":
        return access.drills;
      case "ger":
        return access.gerCreate || access.gerView;
      case "housecard":
        return access.houseCardView;
      case "spending":
        // The view gate plus at least one accessible Individual —
        // without a person there is no ledger to open.
        return access.spendingView && people.length > 0;
    }
  };

  const openDomain = (domain: FieldLogDomain) => {
    // View-only roles never see the entry sheet: their House card row
    // reaches the full (read-only for them) mobile view directly, the
    // same door the House Card tile opens.
    if (domain === "housecard" && !access.houseCardRecord) {
      onOpenHouseCard();
      return;
    }
    setScreen(domain);
  };

  if (screen === "shiftnotes") {
    return (
      <div className={notesFormActive ? "ql-notes-form" : undefined}>
        <MobileIsp
          api={api}
          session={session}
          people={people}
          siteId={siteId}
          siteName={siteName}
          site={site}
          onOpenChart={onOpenChart}
          onBack={() => setScreen("chooser")}
          backLabel="Quick log"
          onEntrySaved={onLogged}
          onFormActiveChange={setNotesFormActive}
        />
      </div>
    );
  }
  if (screen === "health") {
    return (
      <MobileHealth
        api={api}
        session={session}
        people={people}
        onOpenChart={onOpenChart}
        onOpenMedications={onOpenMedications}
        onBack={() => setScreen("chooser")}
        backLabel="Quick log"
        onEntrySaved={onLogged}
      />
    );
  }
  if (screen === "menu") {
    return (
      <MenuLogScreen
        api={api}
        people={people}
        entries={menuEntries}
        todayIso={todayIso}
        onOpenChart={onOpenChart}
        onBack={() => setScreen("chooser")}
        onLogged={onLogged}
      />
    );
  }
  if (screen === "mileage") {
    return (
      <MileageLogScreen
        api={api}
        session={session}
        siteId={siteId}
        people={people}
        trips={trips}
        monthKey={monthKey}
        onBack={() => setScreen("chooser")}
        onLogged={onLogged}
      />
    );
  }
  if (screen === "drills") {
    return (
      <DrillsScreen
        api={api}
        session={session}
        drillRows={drillRows}
        monthKey={monthKey}
        todayIso={todayIso}
        onBack={() => setScreen("chooser")}
        onRecorded={(updated) => {
          setDrillRows((rows) =>
            rows.map((row) => (row.id === updated.id ? updated : row)),
          );
          onLogged();
        }}
      />
    );
  }
  if (screen === "ger") {
    return (
      <MobileGerLog
        api={api}
        session={session}
        siteId={siteId}
        siteName={siteName}
        people={people}
        reports={reports}
        canCreate={access.gerCreate}
        canView={access.gerView}
        onBack={() => {
          keepOpenRecord("openEventReport", null);
          setScreen("chooser");
        }}
        onLogged={onLogged}
      />
    );
  }
  if (screen === "housecard") {
    return (
      <HouseCardLogScreen
        api={api}
        session={session}
        siteId={siteId}
        siteName={siteName}
        people={people}
        entries={houseEntries}
        todayIso={todayIso}
        onOpenHouseCard={onOpenHouseCard}
        onBack={() => setScreen("chooser")}
        onLogged={onLogged}
      />
    );
  }
  if (screen === "spending") {
    return (
      <SpendingLogScreen
        api={api}
        session={session}
        people={people}
        entriesByPerson={spendingEntries}
        canRecord={access.spendingRecord}
        todayIso={todayIso}
        onOpenChart={onOpenChart}
        onOpenSpending={onOpenSpending}
        onBack={() => setScreen("chooser")}
        onLogged={onLogged}
      />
    );
  }

  return (
    <div>
      <p className="msh-section-note">
        Log the day's field records for {siteName}. Everything saved here
        is the same record the desktop shows.
      </p>
      {statusError && (
        <p className="msh-alert" role="alert">
          {statusError}
        </p>
      )}
      <div className="msh-grid ql-grid">
        {DOMAIN_META.filter((domain) => domainVisible(domain.id)).map(
          (domain) => {
            const Icon = domain.icon;
            return (
              <button
                key={domain.id}
                type="button"
                className="msh-tile ql-tile"
                onClick={() => openDomain(domain.id)}
              >
                <span className="msh-tile-icon" aria-hidden="true">
                  <Icon size={26} />
                </span>
                <strong>{domain.label}</strong>
                {domain.tag && (
                  <small className="ql-tile-tag">{domain.tag}</small>
                )}
                <small className="ql-tile-status">
                  {statusFor(domain.id)}
                </small>
              </button>
            );
          },
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── Menu ─────────────────────────────

function MenuLogScreen({
  api,
  people,
  entries,
  todayIso,
  onOpenChart,
  onBack,
  onLogged,
}: {
  api: ComplyraApi;
  people: WorkspaceIndividual[];
  entries: MenuEntryView[];
  todayIso: string;
  onOpenChart: (person: ChartPerson) => void;
  onBack: () => void;
  onLogged: () => void;
}) {
  const [personId, setPersonId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const person = people.find((row) => row.id === personId) ?? null;
  const todays = person ? personDayEntries(entries, person.id, todayIso) : [];

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ Quick log
      </button>
      {!person ? (
        <>
          <p className="msh-section-note">
            Pick the Individual whose meal you are recording.
          </p>
          <MobilePeopleList
            people={people}
            onPick={(row) => setPersonId(row.id)}
          />
        </>
      ) : (
        <>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => setPersonId(null)}
          >
            ‹ All Individuals
          </button>
          <PersonHeader person={person} onOpenChart={onOpenChart} />
          <h3 className="msh-pass-title">
            Meals today · {formatIsoDay(todayIso)}
          </h3>
          <button
            type="button"
            className="msh-button primary block"
            onClick={() => setSheetOpen(true)}
          >
            Record a meal
          </button>
          <div className="msh-list">
            {todays.length === 0 && (
              <p className="msh-empty">Nothing recorded for today yet.</p>
            )}
            {todays.map((entry) => (
              <div key={entry.id} className="msh-row static">
                <span className="msh-row-main">
                  <strong>{mealSlotLabel(entry.mealSlot)}</strong>
                  <small>
                    {entry.foodText} ({amountEatenLabel(entry.amountEaten)})
                  </small>
                  {entry.note && <small>{entry.note}</small>}
                  <small className="msh-status-text">
                    Recorded by {entry.recordedByName}
                  </small>
                </span>
              </div>
            ))}
          </div>
          {sheetOpen && (
            <MenuLogSheet
              api={api}
              person={person}
              todayIso={todayIso}
              onClose={() => setSheetOpen(false)}
              onSaved={() => {
                setSheetOpen(false);
                onLogged();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

function MenuLogSheet({
  api,
  person,
  todayIso,
  onClose,
  onSaved,
}: {
  api: ComplyraApi;
  person: WorkspaceIndividual;
  todayIso: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [entryDate, setEntryDate] = useState(todayIso);
  const [mealSlot, setMealSlot] = useState<MealSlot>("breakfast");
  const [foodText, setFoodText] = useState("");
  const [amountEaten, setAmountEaten] = useState<AmountEaten>("all");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (!foodText.trim()) {
      setError("Record what was eaten.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.saveMenuEntry({
        individualId: person.id,
        entryDate,
        mealSlot,
        foodText,
        amountEaten,
        note,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      setBusy(false);
    }
  };

  return (
    <MobileSheet
      title={<>Record a meal — {person.name}</>}
      backdropLabel="Close menu form"
      onClose={onClose}
    >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void save();
          }}
        >
          <label className="msh-field">
            <span>Date</span>
            <input
              type="date"
              value={entryDate}
              onChange={(event) => setEntryDate(event.target.value)}
              required
            />
          </label>
          <label className="msh-field">
            <span>Meal</span>
            <AppSelect
              value={mealSlot}
              onChange={(next) => setMealSlot(next as MealSlot)}
              options={MEAL_SLOTS.map((slot) => ({
                value: slot,
                label: mealSlotLabel(slot),
              }))}
            />
          </label>
          <label className="msh-field">
            <span>Food eaten</span>
            <input
              type="text"
              value={foodText}
              onChange={(event) => setFoodText(event.target.value)}
              placeholder="e.g. Oatmeal with berries, orange juice"
            />
          </label>
          <label className="msh-field">
            <span>Amount eaten</span>
            <AppSelect
              value={amountEaten}
              onChange={(next) =>
                setAmountEaten(next as AmountEaten)
              }
              options={AMOUNT_EATEN_OPTIONS.map((amount) => ({
                value: amount,
                label: amountEatenLabel(amount),
              }))}
            />
          </label>
          <label className="msh-field">
            <span>Note (optional)</span>
            <input
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {error && (
            <p className="msh-alert" role="alert">
              {error}
            </p>
          )}
          <div className="msh-form-actions">
            <button
              type="button"
              className="msh-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="msh-button primary" disabled={busy}>
              {busy ? "Saving…" : "Save entry"}
            </button>
          </div>
        </form>
    </MobileSheet>
  );
}

// ───────────────────────────── Mileage ─────────────────────────────

function MileageLogScreen({
  api,
  session,
  siteId,
  people,
  trips,
  monthKey,
  onBack,
  onLogged,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  people: WorkspaceIndividual[];
  trips: MileageTripView[];
  monthKey: string;
  onBack: () => void;
  onLogged: () => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const status = mileageMonthStatus(trips, monthKey);
  const newestFirst = [...trips].reverse();

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ Quick log
      </button>
      <h3 className="msh-pass-title">Mileage</h3>
      <p className="msh-section-note">{status.text}</p>
      <button
        type="button"
        className="msh-button primary block"
        onClick={() => setSheetOpen(true)}
      >
        Log a trip
      </button>
      <div className="msh-list">
        {newestFirst.length === 0 && (
          <p className="msh-empty">No trips logged this month.</p>
        )}
        {newestFirst.map((trip) => (
          <div key={trip.id} className="msh-row static">
            <span className="msh-row-main">
              <strong>
                {formatIsoDay(trip.tripDate)} · {trip.miles} miles
              </strong>
              <small>
                {trip.reason} · {trip.odometerStart} → {trip.odometerEnd}
              </small>
              <small className="msh-status-text">
                Driver: {trip.driverName}
                {trip.backfilled ? " · Backfilled" : ""}
              </small>
            </span>
          </div>
        ))}
      </div>
      {sheetOpen && (
        <MileageLogSheet
          api={api}
          session={session}
          siteId={siteId}
          people={people}
          onClose={() => setSheetOpen(false)}
          onSaved={() => {
            setSheetOpen(false);
            onLogged();
          }}
        />
      )}
    </div>
  );
}

function MileageLogSheet({
  api,
  session,
  siteId,
  people,
  onClose,
  onSaved,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  people: WorkspaceIndividual[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [tripDate, setTripDate] = useState(() => centralTodayIso());
  const [odometerStart, setOdometerStart] = useState("");
  const [odometerEnd, setOdometerEnd] = useState("");
  const [riderIds, setRiderIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [driverName, setDriverName] = useState(session.fullName);
  const [signatureName, setSignatureName] = useState(session.fullName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The paper log is one unbroken chain: the desktop form pre-fills the
  // start from the last trip's end, and the API enforces it. Mirror both.
  useEffect(() => {
    let live = true;
    api
      .getLastMileageOdometerEnd(siteId)
      .then((end) => {
        if (live && end !== null) setOdometerStart(String(end));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, siteId]);

  const toggleRider = (id: string) =>
    setRiderIds((ids) =>
      ids.includes(id) ? ids.filter((row) => row !== id) : [...ids, id],
    );

  const save = async () => {
    const input = {
      tripDate,
      odometerStart: Number(odometerStart),
      odometerEnd: Number(odometerEnd),
      riderIds,
      reason,
      driverName,
    };
    const errors = validateTripInput(input);
    if (errors.length > 0) {
      setError(errors[0].message);
      return;
    }
    if (!signatureName.trim()) {
      setError("Sign the trip with your full name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.addMileageTrip({ siteId, ...input, signatureName });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      setBusy(false);
    }
  };

  return (
    <MobileSheet
      title="Log a trip"
      backdropLabel="Close mileage form"
      onClose={onClose}
    >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void save();
          }}
        >
          <label className="msh-field">
            <span>Trip date</span>
            <input
              type="date"
              value={tripDate}
              onChange={(event) => setTripDate(event.target.value)}
              required
            />
          </label>
          <div className="msh-field-pair">
            <label className="msh-field">
              <span>Odometer start</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={odometerStart}
                onChange={(event) => setOdometerStart(event.target.value)}
              />
            </label>
            <label className="msh-field">
              <span>Odometer end</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                value={odometerEnd}
                onChange={(event) => setOdometerEnd(event.target.value)}
              />
            </label>
          </div>
          <fieldset className="msh-fieldset">
            <legend>Who rode (Individuals)</legend>
            {people.map((person) => (
              <label key={person.id} className="msh-confirm">
                <input
                  type="checkbox"
                  checked={riderIds.includes(person.id)}
                  onChange={() => toggleRider(person.id)}
                />
                <span>{personLabel(person, people)}</span>
              </label>
            ))}
            {people.length === 0 && (
              <p className="msh-empty">No Individuals at this home.</p>
            )}
          </fieldset>
          <label className="msh-field">
            <span>Reason for the trip</span>
            <input
              type="text"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Day program"
            />
          </label>
          <label className="msh-field">
            <span>Driver name</span>
            <input
              type="text"
              value={driverName}
              onChange={(event) => setDriverName(event.target.value)}
            />
          </label>
          <label className="msh-field">
            <span>Signature (type full name)</span>
            <input
              type="text"
              value={signatureName}
              onChange={(event) => setSignatureName(event.target.value)}
            />
          </label>
          {error && (
            <p className="msh-alert" role="alert">
              {error}
            </p>
          )}
          <div className="msh-form-actions">
            <button
              type="button"
              className="msh-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="msh-button primary" disabled={busy}>
              {busy ? "Saving…" : "Save trip"}
            </button>
          </div>
        </form>
    </MobileSheet>
  );
}

// ───────────────────────────── Drills ─────────────────────────────

function DrillsScreen({
  api,
  session,
  drillRows,
  monthKey,
  todayIso,
  onBack,
  onRecorded,
}: {
  api: ComplyraApi;
  session: SessionUser;
  drillRows: EmergencyDrill[];
  monthKey: string;
  todayIso: string;
  onBack: () => void;
  onRecorded: (updated: EmergencyDrill) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const rows = drillRows.filter((drill) => drill.monthKey === monthKey);
  const status = drillMonthStatus(drillRows, monthKey);
  const active = rows.find((drill) => drill.id === activeId) ?? null;

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ Quick log
      </button>
      <h3 className="msh-pass-title">Emergency drills</h3>
      <p className="msh-section-note">{status.text}</p>
      <div className="msh-list">
        {rows.length === 0 && (
          <p className="msh-empty">No drills scheduled this month.</p>
        )}
        {rows.map((drill) => (
          <button
            key={drill.id}
            type="button"
            className="msh-row"
            onClick={() => setActiveId(drill.id)}
          >
            <span className="msh-row-main">
              <strong>{DRILL_LABELS[drill.drillType]} drill</strong>
              <small className="msh-status-text">{drillRowStatus(drill)}</small>
            </span>
            <span className="msh-chip-button" aria-hidden="true">
              {drillComplete(drill) ? "Edit" : "Record"}
            </span>
          </button>
        ))}
      </div>
      {active && (
        <DrillLogSheet
          api={api}
          session={session}
          drill={active}
          todayIso={todayIso}
          onClose={() => setActiveId(null)}
          onSaved={(updated) => {
            setActiveId(null);
            onRecorded(updated);
          }}
        />
      )}
    </div>
  );
}

function DrillLogSheet({
  api,
  session,
  drill,
  todayIso,
  onClose,
  onSaved,
}: {
  api: ComplyraApi;
  session: SessionUser;
  drill: EmergencyDrill;
  todayIso: string;
  onClose: () => void;
  onSaved: (updated: EmergencyDrill) => void;
}) {
  const [date, setDate] = useState(drill.date ?? todayIso);
  const [time, setTime] = useState(drill.time ?? centralNowHhmm());
  const [evacTime, setEvacTime] = useState(drill.evacTime ?? "");
  const [leaderName, setLeaderName] = useState(
    drill.leaderName ?? session.fullName,
  );
  const [participants, setParticipants] = useState(drill.participants);
  const [awakeOrSleep, setAwakeOrSleep] = useState(drill.awakeOrSleep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The desktop form asks awake/sleep only for fire and missing-person drills.
  const needsSleep =
    drill.drillType === "fire" || drill.drillType === "missing_person";

  const save = async () => {
    if (!date || !time || !leaderName.trim() || !participants.trim()) {
      setError("Enter the date, time, drill leader, and participants.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.recordEmergencyDrill({
        id: drill.id,
        date,
        time,
        evacTime,
        leaderName,
        participants,
        awakeOrSleep,
      });
      onSaved({
        ...drill,
        date,
        time,
        evacTime: evacTime.trim() || null,
        leaderName: leaderName.trim(),
        participants: participants.trim(),
        awakeOrSleep,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      setBusy(false);
    }
  };

  return (
    <MobileSheet
      title={<>{DRILL_LABELS[drill.drillType]} drill</>}
      backdropLabel="Close drill form"
      onClose={onClose}
    >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void save();
          }}
        >
          <div className="msh-field-pair">
            <label className="msh-field">
              <span>Date</span>
              <input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
              />
            </label>
            <label className="msh-field">
              <span>Time</span>
              <input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                required
              />
            </label>
          </div>
          <label className="msh-field">
            <span>Evac time (optional)</span>
            <input
              type="text"
              value={evacTime}
              onChange={(event) => setEvacTime(event.target.value)}
              placeholder="2:05"
            />
          </label>
          <label className="msh-field">
            <span>Drill leader</span>
            <input
              type="text"
              value={leaderName}
              onChange={(event) => setLeaderName(event.target.value)}
            />
          </label>
          <label className="msh-field">
            <span>Participants</span>
            <input
              type="text"
              value={participants}
              onChange={(event) => setParticipants(event.target.value)}
              placeholder="Names of everyone who took part"
            />
          </label>
          {needsSleep && (
            <label className="msh-field">
              <span>Awake / sleep</span>
              <AppSelect
                value={awakeOrSleep}
                onChange={(next) =>
                  setAwakeOrSleep(next as "awake" | "sleep" | "")
                }
                options={[
                  { value: "", label: "Select" },
                  { value: "awake", label: "Awake" },
                  { value: "sleep", label: "Sleep" },
                ]}
              />
            </label>
          )}
          {error && (
            <p className="msh-alert" role="alert">
              {error}
            </p>
          )}
          <div className="msh-form-actions">
            <button
              type="button"
              className="msh-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="msh-button primary" disabled={busy}>
              {busy ? "Saving…" : "Save drill"}
            </button>
          </div>
        </form>
    </MobileSheet>
  );
}

// ───────────────────────────── House card ─────────────────────────────

/**
 * The Quick log's house-card flow: the home's pinned balance, today's
 * entries, and the shared entry sheet (MoneyEntrySheet) opened for
 * this house — the same sheet, draft mapping, and API the mobile
 * House Card view uses. Saving returns to the chooser, whose balance
 * line reloads. The full view (month totals, close, print) is one row
 * away via "Open house card". Only recording roles reach this screen;
 * the chooser sends view-only roles straight to the full view.
 *
 * Load honesty: the chooser hands over its ledger only once it has
 * actually loaded — null means "not loaded yet" (its load may still
 * be running, or it failed behind the chooser's per-domain guard),
 * never an empty ledger. An empty array is a factual claim ($0.00 in
 * the pin, "Nothing recorded today yet"), so while no ledger is in
 * hand this screen loads it itself and says so — "Loading…" first,
 * and on failure the error with a Try again — the same nullable
 * load state the full House Card view (MobileHouseCard) keeps.
 * Exported for the load-state render tests.
 */
export function HouseCardLogScreen({
  api,
  session,
  siteId,
  siteName,
  people,
  entries: handedEntries,
  todayIso,
  onOpenHouseCard,
  onBack,
  onLogged,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  siteName: string;
  people: WorkspaceIndividual[];
  entries: HouseCardEntryView[] | null;
  todayIso: string;
  onOpenHouseCard: () => void;
  onBack: () => void;
  onLogged: () => void;
}) {
  const [entries, setEntries] = useState<HouseCardEntryView[] | null>(
    handedEntries,
  );
  const [loadError, setLoadError] = useState("");
  const loadAttempted = useRef(handedEntries !== null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetError, setSheetError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    loadAttempted.current = true;
    setLoadError("");
    try {
      setEntries(await api.listHouseCardEntries(siteId));
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Could not load the house card ledger.",
      );
    }
  }, [api, siteId]);

  useEffect(() => {
    if (entries === null && !loadAttempted.current) {
      void load();
    }
  }, [entries, load]);

  const status = entries ? houseCardStatus(entries) : null;
  const ledger = useMemo(
    () => (entries ? buildHouseCardLedger(entries) : []),
    [entries],
  );
  const todayRows = useMemo(
    () => houseTodayRows(ledger, todayIso),
    [ledger, todayIso],
  );
  const todayTotals = useMemo(
    () => houseTodayTotals(ledger, todayIso),
    [ledger, todayIso],
  );
  const categories = useMemo(
    () =>
      orderCategoriesByUse(entries ?? []).map((category) => ({
        value: category,
        label: HOUSE_CARD_CATEGORY_LABELS[category],
        icon: HOUSE_CATEGORY_ICONS[category],
      })),
    [entries],
  );

  const saveSheet = async (values: MoneySheetValues) => {
    setSheetError("");
    let draft: HouseCardEntryDraft;
    try {
      draft = houseSheetToDraft(values);
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : "Check the entry.");
      return;
    }
    setSaving(true);
    try {
      await api.createHouseCardEntry({ siteId, ...draft });
      setSheetOpen(false);
      onLogged();
      onBack();
    } catch (err) {
      setSheetError(
        err instanceof Error ? err.message : "Could not record that entry.",
      );
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <div>
        <button type="button" className="msh-text-button" onClick={onBack}>
          ‹ Quick log
        </button>
        <p className="msh-alert" role="alert">
          The house card ledger could not be loaded. {loadError}
        </p>
        <button
          type="button"
          className="msh-button secondary block"
          onClick={() => void load()}
        >
          Try again
        </button>
      </div>
    );
  }

  if (!entries || !status) {
    return (
      <div>
        <button type="button" className="msh-text-button" onClick={onBack}>
          ‹ Quick log
        </button>
        <p className="msh-empty">Loading the house card ledger…</p>
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ Quick log
      </button>
      <div className="mq-pin">
        <div className="mq-pin-top">
          <span className="mq-pin-label">
            <Wallet size={15} aria-hidden="true" /> House card balance
          </span>
          {status.lowBalance && <span className="mq-flag">Low balance</span>}
        </div>
        <strong className="mq-pin-value">
          {formatCents(status.balanceCents)}
        </strong>
        <span className="mq-pin-sub">
          Today: {formatCents(todayTotals.spentCents)} spent ·{" "}
          {formatCents(todayTotals.receivedCents)} received
        </span>
      </div>
      <button
        type="button"
        className="msh-button primary block"
        onClick={() => {
          setSheetError("");
          setSheetOpen(true);
        }}
      >
        Record an entry
      </button>
      <h3 className="msh-pass-title">
        Today at {siteName} · {formatIsoDay(todayIso)}
      </h3>
      <div className="msh-list">
        {todayRows.length === 0 && (
          <p className="msh-empty">Nothing recorded today yet.</p>
        )}
        {todayRows.map(({ entry, runningBalanceCents }) => (
          <div
            key={entry.id}
            className={`msh-row static mq-row${entry.voided ? " mq-voided" : ""}`}
          >
            <span className="msh-row-main">
              <strong>{houseEntryTitle(entry)}</strong>
              <small>{houseEntryDetail(entry)}</small>
              {entry.note && <small>{entry.note}</small>}
              {entry.voided ? (
                <small className="mq-void-label">
                  Voided — {entry.voidReason} (voided by{" "}
                  {entry.voidedByName ?? "a manager"})
                </small>
              ) : (
                <small className="msh-status-text">
                  Recorded by {entry.recordedByName} ·{" "}
                  {formatCentralTime(entry.createdAt)}
                </small>
              )}
            </span>
            <span className="mq-row-side">
              <strong className="mq-row-amount">
                {houseSignedAmount(entry)}
              </strong>
              <small>
                Balance {entry.voided ? "—" : formatCents(runningBalanceCents)}
              </small>
            </span>
          </div>
        ))}
      </div>
      <div className="msh-list">
        <button type="button" className="msh-row" onClick={onOpenHouseCard}>
          <span className="msh-row-main">
            <strong>Open house card</strong>
            <small>Month totals, close the month, print the statement</small>
          </span>
          <span className="msh-chevron" aria-hidden="true">
            ›
          </span>
        </button>
      </div>
      {sheetOpen && (
        <MoneyEntrySheet
          title="Record an entry"
          kinds={[
            { value: "purchase", label: "Purchase" },
            { value: "credit", label: "Funds received" },
            { value: "refund", label: "Refund" },
          ]}
          detailKind="purchase"
          categories={categories}
          locationLabelFor={(kind) =>
            kind === "credit" ? "Received from" : "Location"
          }
          locationPlaceholderFor={(kind) =>
            kind === "credit"
              ? "e.g. Monthly house funds"
              : "Where was it spent?"
          }
          people={people}
          individualApplies={(values) =>
            values.kind === "purchase" &&
            categoryNeedsIndividual(
              values.category
                ? (values.category as HouseCardCategory)
                : null,
            )
          }
          initial={blankMoneyValues(todayIso, "purchase")}
          userId={session.userId}
          busy={saving}
          error={sheetError}
          saveText="Record entry"
          onClose={() => setSheetOpen(false)}
          onSave={(values) => void saveSheet(values)}
        />
      )}
    </div>
  );
}

// ───────────────────────── Personal spending ─────────────────────────

/**
 * The Quick log's personal-spending flow: pick an Individual, see
 * their pinned balance and recent entries, and record through the
 * shared entry sheet in personal-spending mode — the same sheet,
 * draft mapping, and API the mobile Personal Spending view uses.
 * Saving returns to the chooser, whose combined line reloads. The
 * full view (month ledger, dual-sign-off close, per-Individual print)
 * is one row away via "Open personal spending". View-only roles get
 * the same screens with no Record button — recording follows the
 * #152 role list, and the API enforces per-person assignment scope.
 *
 * Amounts are load-aware (simulation batch 49): the chooser carries
 * each person's current balance, the way the Health door's row does,
 * and "not loaded yet" is never collapsed into an empty ledger — the
 * chooser says "Loading…" and the person view shows the ledger
 * loading state instead of a factual $0.00 and "Nothing recorded
 * yet". The entries normally arrive with the Quick log's status load
 * (spending loads last there, so a fast user can beat it); when a
 * person is opened before that load lands — or it failed behind the
 * status guard — the person view loads that person's ledger itself,
 * with the same error + retry the full Personal Spending view has.
 */
function SpendingLogScreen({
  api,
  session,
  people,
  entriesByPerson,
  canRecord,
  todayIso,
  onOpenChart,
  onOpenSpending,
  onBack,
  onLogged,
}: {
  api: ComplyraApi;
  session: SessionUser;
  people: WorkspaceIndividual[];
  /** The home's loaded lists, or null while the status load has not landed. */
  entriesByPerson: SpendingEntriesByPerson | null;
  canRecord: boolean;
  todayIso: string;
  onOpenChart: (person: ChartPerson) => void;
  onOpenSpending: (person: WorkspaceIndividual) => void;
  onBack: () => void;
  onLogged: () => void;
}) {
  const [personId, setPersonId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetError, setSheetError] = useState("");
  const [saving, setSaving] = useState(false);
  const person = people.find((row) => row.id === personId) ?? null;

  // The opened person's entries: the status load's copy when it has
  // landed, otherwise this view's own load of just that ledger (the
  // fallback also surfaces a failed status load as a real error with
  // a retry, instead of an endless factual $0.00).
  const loadedEntries = person
    ? spendingEntriesFor(entriesByPerson, person.id)
    : null;
  const [ownEntries, setOwnEntries] = useState<{
    personId: string;
    entries: PersonalSpendingEntryView[];
  } | null>(null);
  const [ownLoadError, setOwnLoadError] = useState("");
  const [ownLoadRetry, setOwnLoadRetry] = useState(0);
  useEffect(() => {
    if (!personId || loadedEntries !== null) return;
    let cancelled = false;
    setOwnLoadError("");
    api
      .listPersonalSpendingEntries(personId)
      .then((rows) => {
        if (!cancelled) setOwnEntries({ personId, entries: rows });
      })
      .catch((err) => {
        if (!cancelled) {
          setOwnLoadError(
            err instanceof Error
              ? err.message
              : "Could not load the personal spending ledger.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, personId, loadedEntries, ownLoadRetry]);
  const entries =
    loadedEntries ??
    (ownEntries && ownEntries.personId === personId
      ? ownEntries.entries
      : null);
  const balance = useMemo(
    () => (entries ? computePersonalBalanceCents(entries) : 0),
    [entries],
  );
  const recentRows = useMemo(
    () => (entries ? personalRecentRows(entries) : []),
    [entries],
  );

  const saveSheet = async (values: MoneySheetValues) => {
    if (!person) return;
    setSheetError("");
    let draft: PersonalSpendingEntryDraft;
    try {
      draft = personalSheetToDraft(values);
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : "Check the entry.");
      return;
    }
    setSaving(true);
    try {
      await api.createPersonalSpendingEntry({
        individualId: person.id,
        ...draft,
      });
      setSheetOpen(false);
      onLogged();
      onBack();
    } catch (err) {
      setSheetError(
        err instanceof Error ? err.message : "Could not record that entry.",
      );
      setSaving(false);
    }
  };

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ Quick log
      </button>
      {!person ? (
        <>
          <p className="msh-section-note">
            Pick the Individual whose personal spending you want to open.
          </p>
          <MobilePeopleList
            people={people}
            onPick={(row) => setPersonId(row.id)}
            trailingFor={(row) => {
              const balanceCents = spendingChooserBalanceCents(
                entriesByPerson,
                row.id,
              );
              return balanceCents === null ? (
                <span className="msh-row-amount msh-row-amount-loading">
                  Loading…
                </span>
              ) : (
                <strong className="msh-row-amount">
                  {formatCents(balanceCents)}
                </strong>
              );
            }}
          />
        </>
      ) : (
        <>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => setPersonId(null)}
          >
            ‹ All Individuals
          </button>
          <PersonHeader person={person} onOpenChart={onOpenChart} />
          {entries === null && ownLoadError && (
            <>
              <p className="msh-alert" role="alert">
                The personal spending ledger could not be loaded.{" "}
                {ownLoadError}
              </p>
              <button
                type="button"
                className="msh-button secondary block"
                onClick={() => setOwnLoadRetry((key) => key + 1)}
              >
                Try again
              </button>
            </>
          )}
          {entries === null && !ownLoadError && (
            <p className="msh-empty">
              Loading the personal spending ledger…
            </p>
          )}
          {entries !== null && (
            <>
          <div className="mq-pin">
            <div className="mq-pin-top">
              <span className="mq-pin-label">
                <Wallet size={15} aria-hidden="true" /> Personal funds balance
              </span>
            </div>
            <strong className="mq-pin-value">{formatCents(balance)}</strong>
            <span className="mq-pin-sub">
              {person.name}&rsquo;s own money — separate from the
              home&rsquo;s house card.
            </span>
          </div>
          {canRecord && (
            <button
              type="button"
              className="msh-button primary block"
              onClick={() => {
                setSheetError("");
                setSheetOpen(true);
              }}
            >
              Record an entry
            </button>
          )}
          <h3 className="msh-pass-title">Recent entries</h3>
          <div className="msh-list">
            {recentRows.length === 0 && (
              <p className="msh-empty">
                Nothing recorded in {person.name}&rsquo;s ledger yet.
              </p>
            )}
            {recentRows.map((entry) => (
              <div
                key={entry.id}
                className={`msh-row static mq-row${entry.voided ? " mq-voided" : ""}`}
              >
                <span className="msh-row-main">
                  <strong>{personalEntryTitle(entry)}</strong>
                  <small>
                    {personalEntryDetail(entry)} ·{" "}
                    {formatDate(entry.entryDate)}
                  </small>
                  {entry.note && <small>{entry.note}</small>}
                  {entry.overBalance && !entry.voided && (
                    <small>
                      <span className="ps-flag">Over balance</span>
                    </small>
                  )}
                  {entry.voided ? (
                    <small className="mq-void-label">
                      Voided — {entry.voidReason} (voided by{" "}
                      {entry.voidedByName ?? "a manager"})
                    </small>
                  ) : (
                    <small className="msh-status-text">
                      Recorded by {entry.recordedByName}
                    </small>
                  )}
                </span>
                <span className="mq-row-side">
                  <strong className="mq-row-amount">
                    {personalSignedAmount(entry)}
                  </strong>
                  <small>
                    Balance{" "}
                    {entry.voided
                      ? "—"
                      : formatCents(entry.runningBalanceCents)}
                  </small>
                </span>
              </div>
            ))}
          </div>
          <div className="msh-list">
            <button
              type="button"
              className="msh-row"
              onClick={() => onOpenSpending(person)}
            >
              <span className="msh-row-main">
                <strong>Open personal spending</strong>
                <small>
                  Month ledger, close the month, print the statement
                </small>
              </span>
              <span className="msh-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          </div>
          {sheetOpen && (
            <MoneyEntrySheet
              title="Record an entry"
              kinds={[
                { value: "spend", label: "Spent" },
                { value: "deposit", label: "Funds received" },
              ]}
              detailKind="spend"
              purposeLabel="What was it for?"
              purposePlaceholder="e.g. Clothing — new shoes"
              locationLabelFor={(kind) =>
                kind === "deposit" ? "Received from" : "Where was it spent?"
              }
              locationPlaceholderFor={(kind) =>
                kind === "deposit"
                  ? "e.g. Family — birthday money"
                  : "e.g. Walmart"
              }
              initial={blankMoneyValues(todayIso, "spend")}
              userId={session.userId}
              busy={saving}
              error={sheetError}
              saveText="Record entry"
              onClose={() => setSheetOpen(false)}
              onSave={(values) => void saveSheet(values)}
            />
          )}
            </>
          )}
        </>
      )}
    </div>
  );
}
