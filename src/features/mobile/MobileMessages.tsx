import { useCallback, useEffect, useRef, useState } from "react";
import { EyeOff, MessageSquare, Plus, Search, Send, UserPlus } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  MESSAGE_SEARCH_MIN,
  THREAD_SUBJECT_MAX,
  filterThreads,
  houseGroupIntroText,
  normalizeSearchQuery,
  type MessageContact,
  type MessageSearchHit,
  type MessageThreadDetail,
  type MessageThreadView,
} from "../../data/messaging";
import { announceThreadRead } from "../messaging/messageEvents";
import { composerLength, readDraft, writeDraft } from "../messaging/composer";
import MessagePrivacyNote from "../messaging/MessagePrivacyNote";
import { canUseMessaging } from "../../data/permissions";
import { plainErrorMessage } from "../../data/plainErrors";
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
 */
export default function MobileMessages({
  api,
  session,
  individuals,
  onOpenIndividual,
  onThreadOpenChange,
  focusThreadId = null,
  onFocusHandled,
}: {
  api: ComplyraApi;
  session: SessionUser;
  individuals: { id: string; name: string }[];
  onOpenIndividual?: (individualId: string) => void;
  /** Lets the shell hide the bottom pill while a conversation is open,
   * so the reply composer owns the bottom of the screen. */
  onThreadOpenChange?: (open: boolean) => void;
  /** T591: a conversation to open on arrival (a tapped message notice). */
  focusThreadId?: string | null;
  onFocusHandled?: () => void;
}) {
  const [mode, setMode] = useState<Mode>("list");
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
  const [firstBody, setFirstBody] = useState(() => readDraft(session.userId, "new"));
  // T594 search.
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const allowed = canUseMessaging(session);

  const reloadThreads = useCallback(async () => {
    try {
      setThreads(await api.listMessageThreads());
      setThreadsLoaded(true);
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

  useEffect(() => {
    onThreadOpenChange?.(mode === "thread");
  }, [mode, onThreadOpenChange]);

  // A conversation opens on its latest message, like every chat app.
  useEffect(() => {
    if (mode === "thread" && detail) {
      streamEndRef.current?.scrollIntoView({ block: "end" });
    }
  }, [mode, detail]);

  const openThread = useCallback(
    async (threadId: string) => {
      setError("");
      try {
        const opened = await api.getMessageThread(threadId);
        setDetail(opened);
        setMode("thread");
        await api.markThreadRead(threadId);
        // T595: the bell and badges recount now, not on reload.
        announceThreadRead(threadId);
        await reloadThreads();
      } catch (err) {
        setError(plainErrorMessage(err, "Couldn't open that conversation. Please try again."));
      }
    },
    [api, reloadThreads],
  );

  // T591: a tapped message notice opens its conversation.
  useEffect(() => {
    if (!allowed || !focusThreadId) return;
    void openThread(focusThreadId).then(() => onFocusHandled?.());
  }, [allowed, focusThreadId, openThread, onFocusHandled]);

  // T596: each conversation keeps its own reply draft (memory only).
  const detailId = detail?.id ?? null;
  useEffect(() => {
    setReply(detailId ? readDraft(session.userId, detailId) : "");
  }, [detailId, session.userId]);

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

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(plainErrorMessage(err, "That didn't go through. Please try again."));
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
      writeDraft(session.userId, threadId, "");
      await openThread(threadId);
    });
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
      setPicked([]);
      setSubject("");
      setIndividualId("");
      setFirstBody("");
      writeDraft(session.userId, "new", "");
      setContactQuery("");
      await reloadThreads();
      await openThread(threadId);
    });
  }

  async function addParticipant() {
    if (!detail || !addUserId) return;
    const threadId = detail.id;
    await run(async () => {
      await api.addThreadParticipant(threadId, addUserId);
      setAddUserId("");
      await openThread(threadId);
    });
  }

  async function hideThread() {
    if (!detail) return;
    const threadId = detail.id;
    await run(async () => {
      await api.hideMessageThread(threadId);
      setDetail(null);
      setMode("list");
      await reloadThreads();
    });
  }

  // T596: going back keeps the reply draft for this conversation.
  const backToList = () => {
    setDetail(null);
    setAddUserId("");
    setMode("list");
  };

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
            when that assignment or oversight ends.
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
              {detail.individualName ?? "the Individual"}&rsquo;s chart
            </button>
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
                className={`msh-msg-bubble ${message.senderId === session.userId ? "mine" : ""}`}
              >
                <header>
                  <strong>{message.senderName}</strong>
                  <time dateTime={message.createdAt}>
                    {messageTimeLabel(message.createdAt)}
                  </time>
                </header>
                <p>{message.body}</p>
              </div>
            ),
          )}
          <div ref={streamEndRef} />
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
                writeDraft(session.userId, detail.id, event.target.value);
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
                    label: `${contact.fullName} — ${contact.roleLabel}`,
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
    return (
      <div>
        <button
          type="button"
          className="msh-text-button"
          onClick={() => setMode("list")}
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
                    <strong>{contact.fullName}</strong>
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
            <span>Subject (optional)</span>
            <input
              type="text"
              value={subject}
              maxLength={THREAD_SUBJECT_MAX}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="What is this conversation about?"
            />
          </label>
          <label className="msh-field">
            <span>About an Individual (optional)</span>
            <AppSelect
              value={individualId}
              onChange={(next) => setIndividualId(next)}
              options={[
                { value: "", label: "Not linked to an Individual" },
                ...individuals.map((person) => ({
                  value: person.id,
                  label: person.name,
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
                writeDraft(session.userId, "new", event.target.value);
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
        type="button"
        className="msh-button primary block"
        onClick={() => setMode("new")}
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
            placeholder="Search conversations and messages"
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
            return (
              <button
                key={thread.id}
                type="button"
                className="msh-row"
                onClick={() => void openThread(thread.id)}
                aria-label={`${thread.title}. ${thread.lastMessagePreview}${unread ? `. ${unread}` : ""}`}
              >
                <span className="msh-row-main">
                  <strong>{thread.title}</strong>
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
                      ? ` · About ${thread.individualName}`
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
                onClick={() => void openThread(hit.threadId)}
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
