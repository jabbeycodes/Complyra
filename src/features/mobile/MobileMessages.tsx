import { plainText } from "../../data/plainText";
import { useCallback, useEffect, useRef, useState } from "react";
import { EyeOff, MessageSquare, Plus, Search, Send, UserPlus } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  MESSAGE_SEARCH_MIN,
  SITE_GROUP_NAME_MESSAGE,
  THREAD_SUBJECT_MAX,
  canLeaveThread,
  canRenameThread,
  filterThreads,
  houseGroupIntroText,
  isConversationGone,
  threadMatchReason,
  threadNameField,
  unreadTotal,
  normalizeSearchQuery,
  type MessageContact,
  type MessageSearchHit,
  type MessageThreadDetail,
  type MessageThreadView,
} from "../../data/messaging";
import { announceThreadRead, announceUnreadTotal } from "../messaging/messageEvents";
import LeaveGroup from "../messaging/LeaveGroup";
import RenameGroup from "../messaging/RenameGroup";
import { useLiveInbox } from "../messaging/useLiveInbox";
import { composerLength, readDraft, writeDraft } from "../messaging/composer";
import MessagePrivacyNote from "../messaging/MessagePrivacyNote";
import { canUseMessaging } from "../../data/permissions";
import { plainErrorMessage } from "../../data/plainErrors";
import { showToast } from "../../components/AppToast";
import { AppSelect } from "../../components/AppSelect";
import {
  addableContacts,
  canSendReply,
  canStartConversation,
  filterContacts,
  messageTimeLabel,
  pickedNames,
  threadUnreadText,
  totalUnreadText,
} from "./messages";
import { personLabel, personLabelById, type LabelPerson } from "../../components/personLabel";

type Mode = "list" | "thread" | "new";

/**
 * Mobile Messages — the staff inbox on a phone.
 *
 * A phone layout over the SAME messaging store and API methods the
 * desktop Messages page uses (listMessageThreads / getMessageThread /
 * sendMessage / createMessageThread / markThreadRead /
 * addThreadParticipant / hideMessageThread), so read state, the
 * one-bell-per-burst notification rule, and participant-only visibility
 * are identical on both surfaces. Semantics mirror the desktop page:
 * opening a conversation marks it read; messages cannot be edited or
 * deleted; hiding removes the conversation from your list only, until a
 * newer message arrives; adding someone writes a visible system note.
 * The gate is canUseMessaging — auditors never reach this view (the
 * tile does not render for them either; PR #121).
 *
 * PR #520 retest (2026-12-21):
 *   T592/T618 — the open conversation is the ADDRESS's (`threadId`, App's
 *     one route state, #/messages/<id>), exactly as on the desktop page.
 *     Opening or closing a thread asks the shell to change the address, so
 *     reload, Back/Forward and a copied link reopen the same conversation.
 *   T620 — a tapped conversation shows at once ("Opening…" under its
 *     title); the previous thread is never left on screen behind the URL.
 *     A slow answer for an older tap is dropped.
 *   T619 — a tapped search match opens its thread scrolled to the message,
 *     marked "Search match", like the desktop.
 *
 * Dec 24 sim: T783 group names and T784 live unread, as on the desktop page.
 * Dec 30 sim: T839 leaving a group, as on the desktop page.
 */
export default function MobileMessages({
  api,
  session,
  individuals,
  staff,
  onOpenIndividual,
  onThreadOpenChange,
  threadId = null,
  onThreadChange,
  onBackToList,
}: {
  api: ComplyraApi;
  session: SessionUser;
  individuals: LabelPerson[];
  /** Tells apart two contacts who share a name. */
  staff?: readonly LabelPerson[];
  onOpenIndividual?: (individualId: string) => void;
  /** Lets the shell hide the bottom pill while a conversation is open,
   * so the reply composer owns the bottom of the screen. */
  onThreadOpenChange?: (open: boolean) => void;
  /** T592: the conversation the address names (null = the list). */
  threadId?: string | null;
  /** Ask the shell to open (id) or close (null) a conversation in the address. */
  onThreadChange: (threadId: string | null, options?: { replace?: boolean }) => void;
  /** "‹ Conversations" (the shell steps back to the list entry). */
  onBackToList?: () => void;
}) {
  // "new" is the only mode held here; list vs thread follows the address.
  const [composing, setComposing] = useState(false);
  const [threads, setThreads] = useState<MessageThreadView[]>([]);
  const [detail, setDetail] = useState<MessageThreadDetail | null>(null);
  const [contacts, setContacts] = useState<MessageContact[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState("");
  const [addUserId, setAddUserId] = useState("");
  // New-conversation draft.
  const [contactQuery, setContactQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [individualId, setIndividualId] = useState("");
  const [firstBody, setFirstBody] = useState(() => readDraft(session, "new"));
  // PR #523 review: drafts belong to one agency + person; a change of
  // either under a mounted inbox loads that owner's draft, never carries
  // the previous one's text across.
  const { agencyId, userId } = session;
  const draftScope = useRef(`${agencyId}:${userId}`);
  useEffect(() => {
    const next = `${agencyId}:${userId}`;
    if (draftScope.current === next) return;
    draftScope.current = next;
    setFirstBody(readDraft({ agencyId, userId }, "new"));
  }, [agencyId, userId]);
  // T594 search.
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  // T619: the message a tapped search match should land on.
  const [foundMessageId, setFoundMessageId] = useState<string | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const newButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelled = useRef(false);
  const loadGeneration = useRef(0);
  const listGeneration = useRef(0);
  const threadChangeRef = useRef(onThreadChange);
  threadChangeRef.current = onThreadChange;

  const allowed = canUseMessaging(session);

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
    } finally {
      setLoaded(true);
    }
  }, [api]);

  useEffect(() => {
    if (!allowed) return;
    void reloadThreads();
    void (async () => {
      try {
        setContacts(await api.listMessageContacts());
      } catch {
        setContacts([]);
      }
    })();
  }, [api, allowed, reloadThreads]);

  const mode: Mode = composing ? "new" : threadId ? "thread" : "list";
  useEffect(() => {
    onThreadOpenChange?.(mode === "thread");
  }, [mode, onThreadOpenChange]);

  /** Loads a thread into view, marks it read, and tells the badges. */
  const loadThread = useCallback(
    async (id: string) => {
      const generation = ++loadGeneration.current;
      setError("");
      let opened: MessageThreadDetail;
      try {
        opened = await api.getMessageThread(id);
      } catch (err) {
        if (generation !== loadGeneration.current) return;
        setDetail(null);
        setError(plainErrorMessage(err, "Couldn't open that conversation. Please try again."));
        // A thread this person cannot open (or that is gone) leaves the
        // address on the list instead of a dead link (T594 scoping). Any
        // other failure (a network blip) keeps the link, with Try again
        // (PR #523 review).
        if (isConversationGone(err)) threadChangeRef.current(null, { replace: true });
        return;
      }
      // T620: a slower answer for an earlier tap never replaces this one.
      if (generation !== loadGeneration.current) return;
      setDetail(opened);
      try {
        await api.markThreadRead(id);
        // T595: the bell and badges recount now, not on reload.
        announceThreadRead(id);
      } catch {
        // The conversation is open; it simply stays unread until the next
        // open. Never close what the person is reading over upkeep.
      }
      await reloadThreads();
    },
    [api, reloadThreads],
  );

  useLiveInbox({ api, threads, detail, setDetail, loadGeneration, reloadThreads });

  // T592: the address is the source of truth for the open conversation.
  // T620: the old thread leaves the screen the moment the address changes.
  useEffect(() => {
    if (!allowed) return;
    if (!threadId) {
      loadGeneration.current++;
      setDetail(null);
      setAddUserId("");
      return;
    }
    setComposing(false);
    setDetail((current) => (current?.id === threadId ? current : null));
    void loadThread(threadId);
  }, [allowed, threadId, loadThread]);

  // A conversation opens on its latest message, like every chat app; a
  // search match opens on the matched message instead (T619).
  const shownId = detail && detail.id === threadId ? detail.id : null;
  // Cancel puts focus back on the button that opened the form.
  useEffect(() => {
    if (composing || !cancelled.current) return;
    cancelled.current = false;
    newButtonRef.current?.focus();
  }, [composing]);

  const landedOn = useRef<string | null>(null);
  useEffect(() => {
    if (!shownId || !detail) return;
    const target =
      foundMessageId && detail.messages.some((message) => message.id === foundMessageId)
        ? document.getElementById(`msh-message-${foundMessageId}`)
        : null;
    const key = `${shownId}:${target ? foundMessageId : "end"}:${detail.messages.length}`;
    if (landedOn.current === key) return;
    landedOn.current = key;
    if (target) target.scrollIntoView({ block: "center" });
    else streamEndRef.current?.scrollIntoView({ block: "end" });
  }, [shownId, detail, foundMessageId]);

  // T621: a highlight belongs to the search that found it. Changing or
  // clearing the query drops it.
  useEffect(() => {
    setFoundMessageId(null);
  }, [query]);

  // T596: each conversation keeps its own reply draft (survives reload).
  const detailId = shownId;
  useEffect(() => {
    setReply(detailId ? readDraft({ agencyId, userId }, detailId) : "");
  }, [detailId, agencyId, userId]);

  // T594: message-text search, debounced, participants-only (API-scoped).
  const searchText = normalizeSearchQuery(query);
  useEffect(() => {
    if (!allowed || searchText.length < MESSAGE_SEARCH_MIN) {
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
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, allowed, searchText]);

  if (!allowed) {
    return (
      <p className="msh-empty">
        Staff messaging is not part of your role.
      </p>
    );
  }

  /** Opens a conversation (and, from a search match, its message). */
  function openThread(id: string, messageId: string | null = null) {
    setFoundMessageId(messageId);
    setComposing(false);
    if (id === threadId) {
      void loadThread(id);
      return;
    }
    onThreadChange(id);
  }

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

  async function sendReply() {
    if (!detail || !canSendReply(reply)) return;
    const threadId = detail.id;
    await run(async () => {
      await api.sendMessage(threadId, reply);
      setReply("");
      writeDraft(session, threadId, "");
      setFoundMessageId(null);
      await loadThread(threadId);
    });
  }

  function clearNewConversation() {
    setPicked([]);
    setSubject("");
    setIndividualId("");
    setFirstBody("");
    writeDraft(session, "new", "");
    setContactQuery("");
  }

  function cancelNewConversation() {
    clearNewConversation();
    setError("");
    cancelled.current = true;
    setComposing(false);
  }

  async function startConversation() {
    if (!canStartConversation(picked, firstBody)) return;
    await run(async () => {
      const threadId = await api.createMessageThread({
        recipientUserIds: picked,
        subject,
        body: firstBody,
        individualId: individualId || null,
      });
      clearNewConversation();
      await reloadThreads();
      openThread(threadId);
    });
  }

  async function addParticipant() {
    if (!detail || !addUserId) return;
    const threadId = detail.id;
    await run(async () => {
      await api.addThreadParticipant(threadId, addUserId);
      setAddUserId("");
      await loadThread(threadId);
    });
  }

  async function renameGroup(id: string, name: string) {
    return run(async () => {
      await api.renameMessageThread(id, name);
      await loadThread(id);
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
    const threadId = detail.id;
    await run(async () => {
      await api.hideMessageThread(threadId);
      setDetail(null);
      onThreadChange(null, { replace: true });
      await reloadThreads();
    });
  }

  // T596: going back keeps the reply draft for this conversation.
  const backToList = () => {
    setAddUserId("");
    if (onBackToList) onBackToList();
    else onThreadChange(null);
  };

  if (mode === "thread" && !shownId) {
    // T620: the tapped conversation's own screen, at once, while it loads.
    const pending = threads.find((row) => row.id === threadId);
    return (
      <div className="msh-msg-thread" aria-busy={!error}>
        <button type="button" className="msh-text-button" onClick={backToList}>
          ‹ Conversations
        </button>
        <h3 className="msh-pass-title">{pending?.title ?? "Conversation"}</h3>
        {error ? (
          <div className="msh-notif-error" role="alert">
            <p>{error}</p>
            {threadId && (
              <button
                type="button"
                className="msh-button"
                onClick={() => void loadThread(threadId)}
              >
                Try again
              </button>
            )}
          </div>
        ) : (
          <p className="msh-empty" role="status">
            Opening conversation…
          </p>
        )}
      </div>
    );
  }

  if (mode === "thread" && detail) {
    const addable = addableContacts(contacts, detail);
    const replyLength = composerLength(reply);
    return (
      <div className="msh-msg-thread">
        <button type="button" className="msh-text-button" onClick={backToList}>
          ‹ Conversations
        </button>
        <h3 className="msh-pass-title">{detail.title}</h3>
        {detail.kind === "site_group" ? (
          <p className="msh-section-note">
            House group · Everyone who works at or oversees {detail.title}:{" "}
            {detail.participants.map((row) => row.fullName).join(", ")}. People
            join when they start working at or overseeing this house and leave
            when that assignment or oversight ends. {SITE_GROUP_NAME_MESSAGE}
          </p>
        ) : (
          <p className="msh-section-note">
            With {detail.participants.map((row) => row.fullName).join(", ")}
          </p>
        )}
        {error && (
          <p className="msh-alert" role="alert">
            {error}
          </p>
        )}
        <div className="msh-msg-actions">
          {detail.individualId && onOpenIndividual && (
            <button
              type="button"
              className="msh-chip-button"
              onClick={() => onOpenIndividual(detail.individualId!)}
            >
              <MessageSquare size={16} aria-hidden="true" /> Open{" "}
              {plainText(detail.individualName ?? "the Individual")}&rsquo;s chart
            </button>
          )}
          {canRenameThread(detail) && (
            <RenameGroup
              key={detail.id}
              name={detail.subject}
              busy={busy}
              onSave={(name) => renameGroup(detail.id, name)}
              buttonClass="msh-chip-button"
              primaryClass="msh-button primary"
              fieldClass="msh-field"
              noteClass="msh-section-note"
            />
          )}
          {canLeaveThread(detail) && (
            <LeaveGroup
              busy={busy}
              onLeave={() => void leaveGroup(detail.id)}
              buttonClass="msh-chip-button"
            />
          )}
          <button
            type="button"
            className="msh-chip-button"
            onClick={() => void hideThread()}
            disabled={busy}
          >
            <EyeOff size={16} aria-hidden="true" /> Hide conversation
          </button>
        </div>
        <p className="msh-section-note">
          Hiding removes this conversation from your list only. It comes back
          when someone sends a newer message.
        </p>

        <div className="msh-msg-stream">
          {detail.messages.map((message) =>
            message.kind === "system" ? (
              <p key={message.id} className="msh-msg-system">
                {message.body}
              </p>
            ) : (
              <div
                key={message.id}
                id={`msh-message-${message.id}`}
                className={`msh-msg-bubble ${message.senderId === session.userId ? "mine" : ""}${message.id === foundMessageId ? " found" : ""}`}
              >
                <header>
                  <strong>{message.senderName}</strong>
                  <time dateTime={message.createdAt}>
                    {messageTimeLabel(message.createdAt)}
                  </time>
                  {message.id === foundMessageId && (
                    <span className="msh-msg-found-label">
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
          className="msh-msg-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void sendReply();
          }}
        >
          <label className="msh-msg-composer-field">
            <span className="msh-msg-composer-label">Reply</span>
            <textarea
              value={reply}
              rows={2}
              onChange={(event) => {
                setReply(event.target.value);
                writeDraft(session, detail.id, event.target.value);
              }}
              placeholder="Write a reply…"
              aria-label="Write a reply"
              aria-describedby="msh-reply-length"
            />
            <span
              id="msh-reply-length"
              className={`msh-msg-length${replyLength.over ? " over" : ""}`}
              aria-live="polite"
            >
              {replyLength.label ?? ""}
            </span>
          </label>
          <button
            type="submit"
            className="msh-button primary"
            disabled={busy || !canSendReply(reply)}
          >
            <Send size={18} aria-hidden="true" /> Send
          </button>
        </form>
        {/* T662: after the composer, not before it. The composer is sticky
            over the foot of the screen, so landing on the last message's own
            edge left that message behind it. */}
        <div ref={streamEndRef} />

        {addable.length > 0 && (
          <form
            className="msh-msg-add"
            onSubmit={(event) => {
              event.preventDefault();
              void addParticipant();
            }}
          >
            <h4>Add someone to this conversation</h4>
            <p className="msh-section-note">
              Adding someone is announced in the conversation, and they can
              read the full history.
            </p>
            <label className="msh-field">
              <span>Staff member</span>
              <AppSelect
                value={addUserId}
                onChange={(next) => setAddUserId(next)}
                options={[
                  { value: "", label: "Choose a staff member…" },
                  ...addable.map((contact) => ({
                    value: contact.userId,
                    label: `${personLabelById(contact.userId, contact.fullName, staff)} — ${contact.roleLabel}`,
                  })),
                ]}
              />
            </label>
            <button
              type="submit"
              className="msh-button secondary block"
              disabled={busy || !addUserId}
            >
              <UserPlus size={18} aria-hidden="true" /> Add to conversation
            </button>
          </form>
        )}
      </div>
    );
  }

  if (mode === "new") {
    const visibleContacts = filterContacts(contacts, contactQuery);
    const names = pickedNames(contacts, picked);
    const linkedName = individuals.find((person) => person.id === individualId)?.name ?? null;
    const firstLength = composerLength(firstBody);
    const nameField = threadNameField(picked.length);
    return (
      <div>
        <button
          type="button"
          className="msh-text-button"
          onClick={() => setComposing(false)}
        >
          ‹ Conversations
        </button>
        <h3 className="msh-pass-title">New conversation</h3>
        {error && (
          <p className="msh-alert" role="alert">
            {error}
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void startConversation();
          }}
        >
          <p className="msh-section-note">Who is this conversation with?</p>
          <label className="msh-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              value={contactQuery}
              onChange={(event) => setContactQuery(event.target.value)}
              placeholder="Search staff"
              aria-label="Search staff"
            />
          </label>
          {names.length > 0 && (
            <p className="msh-section-note" role="status">
              Selected: {names.join(", ")}
            </p>
          )}
          <ToggleGroup
            className="msh-list"
            multiple
            value={picked}
            onValueChange={setPicked}
          >
            {contacts.length === 0 && (
              <p className="msh-empty">
                No other staff members can use messaging yet.
              </p>
            )}
            {contacts.length > 0 && visibleContacts.length === 0 && (
              <p className="msh-empty">No staff match your search.</p>
            )}
            {visibleContacts.map((contact) => {
              const selected = picked.includes(contact.userId);
              return (
                <Toggle
                  key={contact.userId}
                  value={contact.userId}
                  className="msh-row"
                >
                  <span className="msh-row-main">
                    <strong>{personLabelById(contact.userId, contact.fullName, staff)}</strong>
                    <small>{contact.roleLabel}</small>
                  </span>
                  {selected && (
                    <span className="msh-chip-button" aria-hidden="true">
                      Selected
                    </span>
                  )}
                </Toggle>
              );
            })}
          </ToggleGroup>

          <label className="msh-field">
            <span>{nameField.label}</span>
            <input
              type="text"
              value={subject}
              maxLength={THREAD_SUBJECT_MAX}
              onChange={(event) => setSubject(event.target.value)}
              placeholder={nameField.placeholder}
              aria-describedby={nameField.help ? "msh-name-help" : undefined}
            />
          </label>
          {nameField.help && (
            <p id="msh-name-help" className="msh-section-note">
              {nameField.help}
            </p>
          )}
          <label className="msh-field">
            <span>About an Individual (optional)</span>
            <AppSelect
              value={individualId}
              onChange={(next) => setIndividualId(next)}
              options={[
                { value: "", label: "Not linked to an Individual" },
                ...individuals.map((person) => ({
                  value: person.id,
                  label: personLabel(person, individuals),
                })),
              ]}
            />
          </label>
          <MessagePrivacyNote className="msh-msg-privacy" individualName={linkedName} />
          <label className="msh-field">
            <span>First message</span>
            <textarea
              value={firstBody}
              rows={4}
              onChange={(event) => {
                setFirstBody(event.target.value);
                writeDraft(session, "new", event.target.value);
              }}
              placeholder="Write the first message…"
              aria-describedby="msh-first-length"
            />
            <span
              id="msh-first-length"
              className={`msh-msg-length${firstLength.over ? " over" : ""}`}
              aria-live="polite"
            >
              {firstLength.label ?? ""}
            </span>
          </label>
          <button
            type="submit"
            className="msh-button primary block"
            disabled={busy || !canStartConversation(picked, firstBody)}
          >
            <Send size={18} aria-hidden="true" /> Start conversation
          </button>
          <button type="button" className="msh-button block" disabled={busy} onClick={cancelNewConversation}>
            Cancel
          </button>
        </form>
      </div>
    );
  }

  const unreadSummary = totalUnreadText(threads);
  const visibleThreads = filterThreads(threads, query);
  const searchActive = searchText.length > 0;
  return (
    <div>
      <p className="msh-section-note">
        Conversations with other staff in this agency. Only the people in a
        conversation can read it. Messages cannot be edited or deleted after
        they are sent.
      </p>
      {threadsLoaded && (
        <p className="msh-section-note" data-testid="house-group-intro">
          {houseGroupIntroText(threads)}
        </p>
      )}
      {unreadSummary && (
        <p className="msh-section-note" role="status">
          {unreadSummary}
        </p>
      )}
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <button
        ref={newButtonRef}
        type="button"
        className="msh-button primary block"
        onClick={() => setComposing(true)}
      >
        <Plus size={18} aria-hidden="true" /> New conversation
      </button>
      {!loaded ? (
        <p className="msh-empty">Loading conversations…</p>
      ) : threads.length === 0 ? (
        <p className="msh-empty">
          No conversations yet. Start a conversation with another staff
          member.
        </p>
      ) : (
        <>
        <label className="msh-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name or message words"
            aria-label="Search conversations and messages"
          />
        </label>
        {searchActive && (
          <p className="msh-section-note" role="status">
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
        <div className="msh-list">
          {visibleThreads.map((thread) => {
            const unread = threadUnreadText(thread);
            const matchReason = searchActive ? threadMatchReason(thread, query) : null;
            return (
              <button
                key={thread.id}
                type="button"
                className={`msh-row${thread.unreadCount > 0 ? " msh-row-unread" : ""}`}
                onClick={() => openThread(thread.id)}
                aria-label={`${thread.title}. ${thread.lastMessagePreview}${unread ? `. ${unread}` : ""}`}
              >
                <span className="msh-row-main">
                  <strong>{thread.title}</strong>
                  {matchReason && <small className="msh-msg-match-reason">{matchReason}</small>}
                  <small className="msh-snippet">
                    {thread.lastMessagePreview
                      ? thread.lastMessageSenderName
                        ? `${thread.lastMessageSenderName}: ${thread.lastMessagePreview}`
                        : thread.lastMessagePreview
                      : "No messages yet."}
                  </small>
                  <small>
                    {thread.kind === "site_group" ? "House group · " : ""}
                    {messageTimeLabel(thread.lastMessageAt)}
                    {thread.individualName
                      ? ` · About ${plainText(thread.individualName)}`
                      : ""}
                  </small>
                  {unread && <span className="msh-msg-unread">{unread}</span>}
                </span>
                <span className="msh-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            );
          })}
        </div>
        {hits.length > 0 && (
          <div className="msh-list" aria-label="Messages that match">
            <h4 className="msh-msg-hits-title">Messages that match</h4>
            {hits.map((hit) => (
              <button
                key={hit.messageId}
                type="button"
                className="msh-row"
                onClick={() => openThread(hit.threadId, hit.messageId)}
              >
                <span className="msh-row-main">
                  <strong>{hit.threadTitle}</strong>
                  <small className="msh-snippet">
                    {hit.senderName}: {hit.snippet}
                  </small>
                  <small>{messageTimeLabel(hit.createdAt)}</small>
                </span>
                <span className="msh-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            ))}
          </div>
        )}
        </>
      )}
    </div>
  );
}
