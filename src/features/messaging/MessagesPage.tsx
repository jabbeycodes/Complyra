/**
 * MESSAGING — the staff inbox.
 *
 * Staff-to-staff conversations for operational roles (administrator,
 * program_manager, house_manager, nurse, dsp, hr).
 * Auditors are excluded by design: messaging is staff communication, not a
 * compliance record surface. Only participants can see a thread; adding
 * someone writes a visible system note in the thread. Messages cannot be
 * edited or deleted after sending; "Hide" only hides the thread for the
 * signed-in user until a newer message arrives.
 *
 * Messaging journey (2026-12-21):
 *   T592 — the open conversation lives in the address (#/messages/<id>).
 *     The page is driven by `threadId` from the route; opening a thread
 *     asks the app to change the address, so a reload, Back/Forward and a
 *     shared link reopen the same conversation.
 *   T594 — search over conversations (title, people, Individual, latest
 *     message) and message text (api.searchMessages, participants only).
 *   T595 — reading a thread announces it, so the nav badge and the bell
 *     recount at once instead of on the next reload.
 *   T596 — nothing typed is cut or lost (see ./composer.ts), and the
 *     "About an Individual" picker carries a privacy note.
 *
 * PR #520 retest (2026-12-21):
 *   T620 — the previous thread leaves the pane the moment the address
 *     changes ("Opening conversation…" under the new title), and the list
 *     marks the row the address names, not the last thread loaded.
 *   T621 — a "Search match" highlight belongs to its search: changing or
 *     clearing the query drops it. Each conversation that matched by a
 *     person, the Individual or the title says why (threadMatchReason).
 *
 * Dec 24 sim:
 *   T783 — a group is named at the start or renamed from its conversation;
 *     a house group says its name follows the house (D67).
 *   T784 — the list and the open conversation keep up with the badge
 *     (useLiveInbox), so a new message shows its row as unread at once.
 *
 * Dec 30 sim, T839: "Leave group" ends the person's membership (enforced in
 * the data layer); "Hide" still only tidies their own list.
 */
import { plainText } from "../../data/plainText";
import { useCallback, useEffect, useRef, useState } from "react";
import { EyeOff, MessageSquare, Plus, Search, Send, UserPlus } from "lucide-react";
import { Empty } from "../../components";
import { useData } from "../../data/DataProvider";
import { plainErrorMessage } from "../../data/plainErrors";
import { showToast } from "../../components/AppToast";
import {
  HOUSE_GROUP_MEMBERSHIP_NOTE,
  MESSAGE_SEARCH_MIN,
  SITE_GROUP_NAME_MESSAGE,
  THREAD_SUBJECT_MAX,
  canLeaveThread,
  canRenameThread,
  filterThreads,
  houseGroupIntroText,
  normalizeSearchQuery,
  threadMatchReason,
  threadNameField,
  unreadTotal,
  unreadTotalText,
  type MessageContact,
  type MessageSearchHit,
  type MessageThreadDetail,
  type MessageThreadView,
} from "../../data/messaging";
import { announceThreadRead, announceUnreadTotal } from "./messageEvents";
import LeaveGroup from "./LeaveGroup";
import RenameGroup from "./RenameGroup";
import { useLiveInbox } from "./useLiveInbox";
import { canSendText, composerLength, readDraft, writeDraft } from "./composer";
import MessagePrivacyNote from "./MessagePrivacyNote";
import "./messaging.css";
import { personLabel, personLabelById } from "../../components/personLabel";

function timeLabel(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** How long typing pauses before the message-text search runs. */
const SEARCH_DEBOUNCE_MS = 250;
const NEW_DRAFT_SLOT = "new";

export type ThreadChangeOptions = { replace?: boolean };

export default function MessagesPage({
  threadId = null,
  onThreadChange,
  onOpenIndividual,
}: {
  /** T592: the conversation the address names (null = the list). */
  threadId?: string | null;
  /** Ask the app to open (id) or close (null) a conversation in the address. */
  onThreadChange: (threadId: string | null, options?: ThreadChangeOptions) => void;
  onOpenIndividual?: (individualId: string) => void;
}) {
  const { api, session, workspace } = useData();
  const userId = session?.userId ?? "";
  const [threads, setThreads] = useState<MessageThreadView[]>([]);
  // T489: the house-group sentence waits for the list, so nobody is
  // promised a group before we know they have one.
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [detail, setDetail] = useState<MessageThreadDetail | null>(null);
  const [contacts, setContacts] = useState<MessageContact[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [reply, setReply] = useState("");
  const [addUserId, setAddUserId] = useState("");
  // New-conversation draft.
  const [picked, setPicked] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [individualId, setIndividualId] = useState("");
  const [firstBody, setFirstBody] = useState(() => readDraft(session, NEW_DRAFT_SLOT));
  // PR #523 review: drafts belong to one agency + person. If the signed-in
  // agency or person changes under a mounted page, the new-conversation box
  // shows that owner's draft (usually none), never the previous one's text.
  const agencyId = session?.agencyId ?? "";
  const draftScope = useRef(`${agencyId}:${userId}`);
  useEffect(() => {
    const next = `${agencyId}:${userId}`;
    if (draftScope.current === next) return;
    draftScope.current = next;
    setFirstBody(readDraft({ agencyId, userId }, NEW_DRAFT_SLOT));
  }, [agencyId, userId]);
  // T594 search.
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [foundMessageId, setFoundMessageId] = useState<string | null>(null);
  const newButtonRef = useRef<HTMLButtonElement | null>(null);
  const loadGeneration = useRef(0);
  const listGeneration = useRef(0);
  // The app's callback may be a fresh function each render; a ref keeps the
  // thread loader (and the effect that runs it) stable.
  const threadChangeRef = useRef(onThreadChange);
  threadChangeRef.current = onThreadChange;
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const reloadThreads = useCallback(async () => {
    const request = ++listGeneration.current;
    try {
      const rows = await api.listMessageThreads();
      // An older, slower answer never replaces a newer list.
      if (request !== listGeneration.current) return;
      setThreads(rows);
      setThreadsLoaded(true);
      announceUnreadTotal("inbox", unreadTotal(rows));
    } catch (err) {
      setError(plainErrorMessage(err, "Couldn't load your conversations. Please try again."));
    }
  }, [api]);

  useEffect(() => {
    void reloadThreads();
    void (async () => {
      try {
        setContacts(await api.listMessageContacts());
      } catch {
        setContacts([]);
      }
    })();
  }, [api, reloadThreads]);

  /** Loads a thread into view, marks it read, and tells the badges. */
  const loadThread = useCallback(
    async (id: string, { focus }: { focus: boolean }) => {
      const generation = ++loadGeneration.current;
      setError("");
      try {
        const opened = await api.getMessageThread(id);
        if (generation !== loadGeneration.current) return;
        setDetail(opened);
        setShowNew(false);
        await api.markThreadRead(id);
        announceThreadRead(id);
        await reloadThreads();
        if (focus) headingRef.current?.focus();
      } catch (err) {
        if (generation !== loadGeneration.current) return;
        setDetail(null);
        setError(plainErrorMessage(err, "Couldn't open that conversation. Please try again."));
        // A thread this person cannot open (or that no longer exists)
        // leaves the address on the list instead of a dead link.
        threadChangeRef.current(null, { replace: true });
      }
    },
    [api, reloadThreads],
  );

  useLiveInbox({ api, threads, detail, setDetail, loadGeneration, reloadThreads });

  // T592: the address is the source of truth for the open conversation.
  useEffect(() => {
    if (!threadId) {
      loadGeneration.current++;
      setDetail(null);
      return;
    }
    // T620: never leave the previous conversation under the new address.
    setDetail((current) => (current?.id === threadId ? current : null));
    void loadThread(threadId, { focus: true });
  }, [threadId, loadThread]);

  // T621: a highlight belongs to the search that found it.
  useEffect(() => {
    setFoundMessageId(null);
  }, [query]);

  // T596: each conversation keeps its own reply draft.
  const detailId = detail?.id ?? null;
  useEffect(() => {
    setReply(detailId ? readDraft({ agencyId, userId }, detailId) : "");
    setAddUserId("");
  }, [detailId, agencyId, userId]);

  // T594: a found message is scrolled into view once its thread renders.
  useEffect(() => {
    if (!foundMessageId || !detail) return;
    if (!detail.messages.some((message) => message.id === foundMessageId)) return;
    document
      .getElementById(`message-${foundMessageId}`)
      ?.scrollIntoView({ block: "center" });
  }, [foundMessageId, detail]);

  // T594: message-text search, debounced, participants-only (API-scoped).
  const searchText = normalizeSearchQuery(query);
  useEffect(() => {
    if (searchText.length < MESSAGE_SEARCH_MIN) {
      setHits([]);
      setSearching(false);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void api
        .searchMessages(searchText)
        .then((rows) => {
          if (live) setHits(rows);
        })
        .catch(() => {
          if (live) setHits([]);
        })
        .finally(() => {
          if (live) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, searchText]);

  if (!session) return null;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (err) {
      setError(plainErrorMessage(err, "That didn't go through. Please try again."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openThread(id: string, messageId: string | null = null) {
    setFoundMessageId(messageId);
    if (id === threadId) {
      void loadThread(id, { focus: true });
      return;
    }
    onThreadChange(id);
  }

  function clearNewConversation() {
    setPicked([]);
    setSubject("");
    setIndividualId("");
    setFirstBody("");
    writeDraft(session, NEW_DRAFT_SLOT, "");
  }

  function cancelNewConversation() {
    clearNewConversation();
    setError("");
    setShowNew(false);
    newButtonRef.current?.focus();
  }

  async function startConversation() {
    await run(async () => {
      const newId = await api.createMessageThread({
        recipientUserIds: picked,
        subject,
        body: firstBody,
        individualId: individualId || null,
      });
      clearNewConversation();
      await reloadThreads();
      openThread(newId);
    });
  }

  async function sendReply() {
    if (!detail || !canSendText(reply)) return;
    const id = detail.id;
    await run(async () => {
      await api.sendMessage(id, reply);
      setReply("");
      writeDraft(session, id, "");
      await loadThread(id, { focus: false });
    });
  }

  async function addParticipant() {
    if (!detail || !addUserId) return;
    const id = detail.id;
    await run(async () => {
      await api.addThreadParticipant(id, addUserId);
      setAddUserId("");
      await loadThread(id, { focus: false });
    });
  }

  async function renameGroup(id: string, name: string) {
    return run(async () => {
      await api.renameMessageThread(id, name);
      await loadThread(id, { focus: false });
    });
  }

  async function leaveGroup(id: string) {
    await run(async () => {
      await api.leaveMessageThread(id);
      writeDraft(session, id, "");
      // Leftover "New message" notices would open a conversation they left.
      announceThreadRead(id);
      setDetail(null);
      onThreadChange(null, { replace: true });
      showToast("You left the group.");
      await reloadThreads();
    });
  }

  async function hideThread() {
    if (!detail) return;
    const id = detail.id;
    await run(async () => {
      await api.hideMessageThread(id);
      setDetail(null);
      onThreadChange(null, { replace: true });
      await reloadThreads();
    });
  }

  const detailIsGroup = detail?.kind === "site_group";
  const addableContacts = detail && !detailIsGroup
    ? contacts.filter(
        (contact) =>
          !detail.participants.some((row) => row.userId === contact.userId),
      )
    : [];
  const visibleThreads = filterThreads(threads, query);
  const unreadSummary = unreadTotalText(unreadTotal(threads));
  const nameField = threadNameField(picked.length);
  const searchActive = searchText.length > 0;
  const pendingThread =
    threadId && detail?.id !== threadId ? threads.find((row) => row.id === threadId) ?? null : null;
  const linkedName =
    (workspace?.individuals ?? []).find((person) => person.id === individualId)?.name ?? null;
  const replyLength = composerLength(reply);
  const firstLength = composerLength(firstBody);

  return (
    <section aria-labelledby="messages-heading">
      <h1 id="messages-heading">Messages</h1>
      <p className="stack-help">
        Conversations with other staff in this agency. Only the people in a
        conversation can read it. Messages cannot be edited or deleted after
        they are sent.
      </p>
      {threadsLoaded && (
        <p className="stack-help" data-testid="house-group-intro">
          {houseGroupIntroText(threads)}
        </p>
      )}
      {unreadSummary && (
        <p className="message-unread-summary" role="status">
          {unreadSummary}
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="message-toolbar">
        <button
          ref={newButtonRef}
          type="button"
          className="button primary"
          aria-expanded={showNew}
          onClick={() => {
            setShowNew((value) => !value);
            if (threadId) onThreadChange(null);
          }}
        >
          <Plus size={16} /> New conversation
        </button>
      </div>

      {showNew && (
        <form
          className="message-new-form"
          onSubmit={(event) => {
            event.preventDefault();
            void startConversation();
          }}
        >
          <h2>New conversation</h2>
          <fieldset>
            <legend>Who is this conversation with?</legend>
            <div className="message-contact-list">
              {contacts.length === 0 && (
                <p>No other staff members can use messaging yet.</p>
              )}
              {contacts.map((contact) => (
                <label key={contact.userId}>
                  <input
                    type="checkbox"
                    checked={picked.includes(contact.userId)}
                    onChange={(event) =>
                      setPicked((current) =>
                        event.target.checked
                          ? [...current, contact.userId]
                          : current.filter((id) => id !== contact.userId),
                      )
                    }
                  />
                  {personLabelById(contact.userId, contact.fullName, workspace?.staff)} — {contact.roleLabel}
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            {nameField.label}
            <input
              type="text"
              value={subject}
              maxLength={THREAD_SUBJECT_MAX}
              aria-describedby={nameField.help ? "message-name-help" : undefined}
              onChange={(event) => setSubject(event.target.value)}
              placeholder={nameField.placeholder}
            />
          </label>
          {nameField.help && (
            <p id="message-name-help" className="stack-help">
              {nameField.help}
            </p>
          )}
          <label>
            About an Individual (optional)
            <select
              value={individualId}
              aria-describedby="message-privacy-note"
              onChange={(event) => setIndividualId(event.target.value)}
            >
              <option value="">Not linked to an Individual</option>
              {(workspace?.individuals ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {personLabel(person, workspace?.individuals ?? [])}
                </option>
              ))}
            </select>
          </label>
          <MessagePrivacyNote
            id="message-privacy-note"
            className="message-privacy-note"
            individualName={linkedName}
          />
          <label>
            First message
            <textarea
              value={firstBody}
              rows={4}
              aria-describedby="message-first-length"
              onChange={(event) => {
                setFirstBody(event.target.value);
                writeDraft(session, NEW_DRAFT_SLOT, event.target.value);
              }}
              placeholder="Write the first message…"
            />
          </label>
          <p
            id="message-first-length"
            className={`message-length${firstLength.over ? " over" : ""}`}
            aria-live="polite"
          >
            {firstLength.label ?? ""}
          </p>
          <div className="message-form-actions">
            <button
              type="submit"
              className="button primary"
              disabled={busy || picked.length === 0 || !canSendText(firstBody)}
            >
              <Send size={16} /> Start conversation
            </button>
            <button type="button" className="button" disabled={busy} onClick={cancelNewConversation}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="messages-layout">
        <div className="messages-column">
          <label className="message-search">
            <span className="message-search-label">Search conversations and messages</span>
            <span className="message-search-field">
              <Search size={18} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name or message words"
              />
            </span>
          </label>
          {searchActive && (
            <p className="message-search-status" role="status">
              {visibleThreads.length === 0 && hits.length === 0 && !searching
                ? `Nothing matches “${searchText}”.`
                : `${visibleThreads.length} conversation${visibleThreads.length === 1 ? "" : "s"}` +
                  (searchText.length >= MESSAGE_SEARCH_MIN
                    ? searching
                      ? " · searching messages…"
                      : ` · ${hits.length} message${hits.length === 1 ? "" : "s"}`
                    : "")}
            </p>
          )}
          <div className="messages-list" aria-label="Your conversations">
            {!threadsLoaded && !error && (
              <Empty loading title="Loading conversations…" />
            )}
            {threads.length === 0 && !showNew && threadsLoaded && (
              <Empty
                title="No conversations yet"
                text="Start a conversation with another staff member."
                actions={
                  <button type="button" className="button" onClick={() => setShowNew(true)}>
                    <Plus size={16} /> New conversation
                  </button>
                }
              />
            )}
            {visibleThreads.map((thread) => {
              const matchReason = searchActive ? threadMatchReason(thread, query) : null;
              return (
              <button
                key={thread.id}
                type="button"
                className={`message-thread-row ${threadId === thread.id ? "active" : ""}${thread.unreadCount > 0 ? " unread" : ""}`}
                onClick={() => openThread(thread.id)}
                aria-current={threadId === thread.id ? "true" : undefined}
              >
                <h3>{thread.title}</h3>
                {matchReason && <p className="message-match-reason">{matchReason}</p>}
                <p>
                  {thread.lastMessagePreview ||
                    (thread.kind === "site_group" ? "No messages yet." : "")}
                </p>
                <span className="message-thread-meta">
                  {thread.kind === "site_group" && (
                    <span className="message-group-label">House group</span>
                  )}
                  <span>{timeLabel(thread.lastMessageAt)}</span>
                  {thread.individualName && (
                    <span>About {plainText(thread.individualName)}</span>
                  )}
                  {thread.unreadCount > 0 && (
                    <span className="message-unread-label">
                      Unread · {thread.unreadCount}
                    </span>
                  )}
                </span>
              </button>
              );
            })}
          </div>
          {hits.length > 0 && (
            <div className="message-search-hits" aria-label="Messages that match">
              <h3>Messages that match</h3>
              {hits.map((hit) => (
                <button
                  key={hit.messageId}
                  type="button"
                  className="message-hit"
                  onClick={() => openThread(hit.threadId, hit.messageId)}
                >
                  <strong>{hit.threadTitle}</strong>
                  <span className="message-hit-snippet">
                    {hit.senderName}: {hit.snippet}
                  </span>
                  <span className="message-thread-meta">
                    <span>{timeLabel(hit.createdAt)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {threadId && !detail && !error && (
          <article className="message-view" aria-busy="true" aria-labelledby="thread-heading">
            <h2 id="thread-heading" tabIndex={-1}>
              {pendingThread?.title ?? "Conversation"}
            </h2>
            <p className="stack-help" role="status">
              Opening conversation…
            </p>
          </article>
        )}

        {detail && detail.id === threadId && (
          <article className="message-view" aria-labelledby="thread-heading">
            <h2 id="thread-heading" ref={headingRef} tabIndex={-1}>
              {detail.title}
            </h2>
            {detailIsGroup ? (
              <>
                <p className="message-participants">
                  <span className="message-group-label">House group</span>{" "}
                  Everyone who works at or oversees {detail.title}:{" "}
                  {detail.participants.map((row) => row.fullName).join(", ")}
                </p>
                <p className="stack-help">
                  {HOUSE_GROUP_MEMBERSHIP_NOTE} {SITE_GROUP_NAME_MESSAGE}
                </p>
              </>
            ) : (
              <p className="message-participants">
                With{" "}
                {detail.participants
                  .map((row) => row.fullName)
                  .join(", ")}
              </p>
            )}
            <div className="message-toolbar">
              {detail.individualId && onOpenIndividual && (
                <button
                  type="button"
                  className="button"
                  onClick={() => onOpenIndividual(detail.individualId!)}
                >
                  <MessageSquare size={16} /> Open{" "}
                  {plainText(detail.individualName ?? "the Individual")}&rsquo;s chart
                </button>
              )}
              {canRenameThread(detail) && (
                <RenameGroup
                  key={detail.id}
                  name={detail.subject}
                  busy={busy}
                  onSave={(name) => renameGroup(detail.id, name)}
                  buttonClass="button"
                  primaryClass="button primary"
                  noteClass="stack-help"
                />
              )}
              {canLeaveThread(detail) && (
                <LeaveGroup
                  busy={busy}
                  onLeave={() => void leaveGroup(detail.id)}
                  buttonClass="button"
                />
              )}
              <button
                type="button"
                className="button"
                onClick={() => void hideThread()}
                disabled={busy}
              >
                <EyeOff size={16} /> Hide conversation
              </button>
            </div>
            <p className="stack-help">
              Hiding removes this conversation from your list only. It comes
              back when someone sends a newer message.
            </p>

            <div className="message-stream">
              {detail.messages.map((message) =>
                message.kind === "system" ? (
                  <p key={message.id} className="message-system-note">
                    {message.body}
                  </p>
                ) : (
                  <div
                    key={message.id}
                    id={`message-${message.id}`}
                    className={`message-bubble ${message.senderId === session.userId ? "mine" : ""}${message.id === foundMessageId ? " found" : ""}`}
                  >
                    <header>
                      <strong>{message.senderName}</strong>
                      <time dateTime={message.createdAt}>
                        {timeLabel(message.createdAt)}
                      </time>
                      {message.id === foundMessageId && (
                        <span className="message-found-label">
                          <Search size={12} aria-hidden="true" /> Search match
                        </span>
                      )}
                    </header>
                    <p>{message.body}</p>
                  </div>
                ),
              )}
            </div>

            <form
              className="message-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void sendReply();
              }}
            >
              <label>
                Reply
                <textarea
                  value={reply}
                  rows={3}
                  aria-describedby="message-reply-length"
                  onChange={(event) => {
                    setReply(event.target.value);
                    writeDraft(session, detail.id, event.target.value);
                  }}
                  placeholder="Write a reply…"
                />
              </label>
              <p
                id="message-reply-length"
                className={`message-length${replyLength.over ? " over" : ""}`}
                aria-live="polite"
              >
                {replyLength.label ?? ""}
              </p>
              <button
                type="submit"
                className="button primary"
                disabled={busy || !canSendText(reply)}
              >
                <Send size={16} /> Send reply
              </button>
            </form>

            {addableContacts.length > 0 && (
              <form
                className="message-add-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void addParticipant();
                }}
              >
                <h3>Add someone to this conversation</h3>
                <p className="stack-help">
                  Adding someone is announced in the conversation, and they
                  can read the full history.
                </p>
                <label>
                  Staff member
                  <select
                    value={addUserId}
                    onChange={(event) => setAddUserId(event.target.value)}
                  >
                    <option value="">Choose a staff member…</option>
                    {addableContacts.map((contact) => (
                      <option key={contact.userId} value={contact.userId}>
                        {personLabelById(contact.userId, contact.fullName, workspace?.staff)} — {contact.roleLabel}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  className="button"
                  disabled={busy || !addUserId}
                >
                  <UserPlus size={16} /> Add to conversation
                </button>
              </form>
            )}
          </article>
        )}

        {/* T630: the reading pane is never a blank panel. With nothing
            open it says what goes there and how to fill it. */}
        {!threadId && !detail && threadsLoaded && threads.length > 0 && (
          <div className="message-view message-view-idle">
            <Empty
              title="No conversation open"
              text="Choose a conversation on the left to read it here, or start a new one."
            />
          </div>
        )}
      </div>
    </section>
  );
}
