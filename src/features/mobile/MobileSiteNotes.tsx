import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  isLateShiftNote,
  LATE_SHIFT_NOTE_LABEL,
  type IspProgramView,
  type IspScoringMethod,
  type ShiftNoteView,
  type SiteShiftNoteView,
} from "../../data/shiftNotes";
import { scoreCaption } from "../../data/ispConfiguration";
import { canEnterShiftNotes } from "../../data/permissions";
import ReportChartLink from "../ger/ReportChartLink";
import { chartSectionId } from "../sectionLinks";
import MobilePeopleList from "./MobilePeopleList";
import { NoteReadView } from "./MobileIsp";
import { keepOpenRecord, openRecordOn } from "./openRecord";
import type { WorkspaceIndividual } from "./types";
import { centralTodayIso, formatCentralTime, formatDoseTime } from "./mar";
import { groupNotesByDay, noteTimeText, windowHistory } from "./isp";

/**
 * Home-wide shift-note history — the audit/oversight view inside the ISP
 * Data door (there is no separate Shift Notes destination: a shift note
 * is an ISP data entry). Where the per-person entries list reads one
 * Individual's notes through an API read capped at 30, this list reads
 * the whole home's notes (getSiteShiftNotes), so notes tied to older or
 * not-currently-visible plans, and notes beyond one person's cap, stay
 * reachable. The list is windowed to the most recent entries and says
 * so plainly whenever the window cuts older entries off.
 */
export default function MobileSiteNotes({
  api,
  session,
  siteId,
  siteName,
  people,
  view,
  onBack,
  onCreateEntry,
}: {
  api: ComplyraApi;
  session: SessionUser;
  siteId: string;
  siteName: string;
  people: WorkspaceIndividual[];
  /** The phone screen this is on: ISP Data itself, or Quick log. */
  view: "isp" | "quicklog";
  onBack: () => void;
  onCreateEntry: (personId: string) => void;
}) {
  const todayIso = centralTodayIso();
  const [notes, setNotes] = useState<SiteShiftNoteView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(() => openRecordOn("openShiftNote", view));
  const [scoring, setScoring] = useState<{
    program?: IspProgramView;
    methods: IspScoringMethod[];
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const canEnter = canEnterShiftNotes(session.roleKey);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setNotes(await api.getSiteShiftNotes(siteId));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, siteId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const windowed = useMemo(
    () =>
      windowHistory(
        [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      ),
    [notes],
  );
  const groups = useMemo(
    () => groupNotesByDay(windowed.visible, todayIso),
    [windowed, todayIso],
  );

  const openNote = (id: string | null) => {
    setSelectedId(id);
    keepOpenRecord("openShiftNote", id);
  };
  const personOf = useMemo(() => {
    const byId = new Map(people.map((person) => [person.id, person]));
    return (id: string) => byId.get(id);
  }, [people]);
  const nameOf = (id: string) => personOf(id)?.name ?? "An Individual";

  const selected = notes.find((note) => note.id === selectedId) ?? null;
  const individualId = selected?.individualId;
  const programId = selected?.programId;
  useEffect(() => {
    setScoring(null);
    if (!individualId) return;
    let current = true;
    // Score captions come from the tasks' own scales (one read per open note).
    // Without them they fall back to a generic label; the note still reads.
    api.getIspData(individualId).then(
      (data) => {
        if (!current) return;
        setScoring({
          program: data.programs.find((program) => program.id === programId),
          methods: data.scoringMethods,
        });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, individualId, programId]);

  if (selected) {
    const levelCaption = (levelId: string) =>
      scoreCaption(levelId, scoring?.program, scoring?.methods ?? []);
    return (
      <div>
        <button
          type="button"
          className="msh-text-button"
          onClick={() => openNote(null)}
        >
          ‹ All entries
        </button>
        <ReportChartLink
          className="msh-button secondary msh-chart-link"
          person={personOf(selected.individualId)}
          roleKey={session.roleKey}
          section={chartSectionId("shiftNotes")}
        />
        <NoteReadView
          note={selected as ShiftNoteView}
          levelCaption={levelCaption}
          individualName={nameOf(selected.individualId)}
        />
      </div>
    );
  }

  if (picking) {
    return (
      <div>
        <button
          type="button"
          className="msh-text-button"
          onClick={() => setPicking(false)}
        >
          ‹ All entries
        </button>
        <p className="msh-section-note">
          A shift note is collected against the Individual's active ISP plan.
          Pick who the note is about:
        </p>
        <MobilePeopleList
          people={people}
          onPick={(person) => onCreateEntry(person.id)}
        />
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ ISP Data
      </button>
      <p className="msh-section-note">
        Shift notes at {siteName}, newest first. Times are Central.
      </p>
      {canEnter && (
        <button
          type="button"
          className="msh-button primary block"
          onClick={() => setPicking(true)}
        >
          Create shift note
        </button>
      )}
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      {loading && <p className="msh-empty">Loading shift notes…</p>}
      {!loading && notes.length === 0 && (
        <p className="msh-empty">No shift notes yet at this home.</p>
      )}
      {!loading && windowed.truncated && (
        <p className="msh-section-note">
          Showing the most recent {windowed.visible.length} of{" "}
          {windowed.total} entries at this home.
        </p>
      )}
      {groups.map((group) => (
        <div key={group.dateIso} className="msh-day-group">
          <h4 className="msh-day-heading">
            {group.label ? `${group.label} · ` : ""}
            {group.dateText}
          </h4>
          <div className="msh-list">
            {group.notes.map((note) => (
              <button
                key={note.id}
                type="button"
                className="msh-row"
                onClick={() => openNote(note.id)}
              >
                <span className="msh-row-main">
                  <strong>
                    {nameOf(note.individualId)}
                    {isLateShiftNote(note)
                      ? ` · ${LATE_SHIFT_NOTE_LABEL}`
                      : ""}
                  </strong>
                  <small>
                    {note.staffName}
                    {note.staffTitle ? ` · ${note.staffTitle}` : ""} ·{" "}
                    {formatCentralTime(note.createdAt)} Central
                  </small>
                  <small>{noteTimeText(note, formatDoseTime)}</small>
                  <small className="msh-snippet">{note.summary}</small>
                </span>
                <span className="msh-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
