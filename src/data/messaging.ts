/**
 * MESSAGING — staff-to-staff internal messaging domain.
 *
 * Conversations among agency staff (1:1 and small groups), optionally linked
 * to one Individual. Original Complyrer design in this codebase's own
 * patterns: the permission is `messages.use` (operational roles only —
 * auditors are excluded by design, because messaging is staff
 * communication, not a compliance record surface), the APIs mirror the
 * GER/health fan-out (local push + hosted `notify-event`), and read state
 * is per participant.
 *
 * Integrity rules (enforced again at the DB layer in
 * supabase/migrations/20261027151000_internal_messaging.sql):
 *  - participants only: nobody can read or be silently added to a thread;
 *    adding a participant writes a visible system note into the thread;
 *  - messages are append-only: no edit, no delete, sender is always the
 *    signed-in user (system notes have no sender);
 *  - a new message notifies the other participants once per unread burst
 *    (dedupe keyed to the first unread message), never one bell entry per
 *    message in a burst.
 */
import { dedupeKeyFor } from "../features/notifications/notify";
import { MESSAGING_ROLE_KEYS } from "./permissions";
import { plainText } from "./plainText";

export const MESSAGE_BODY_MAX = 4000;
export const THREAD_SUBJECT_MAX = 120;
export const MESSAGE_PREVIEW_MAX = 140;

export type MessageKind = "user" | "system";

/**
 * "direct": a conversation staff start themselves (participants chosen by
 * the creator). "site_group": D67 — the one staff group per program site,
 * named after the site, created and kept in sync by the system (membership
 * follows home house + house assignments; nobody adds or removes by hand).
 */
export type MessageThreadKind = "direct" | "site_group";

/** Stored thread row (local store shape; the hosted API maps snake_case to this). */
export interface MessageThreadRow {
  id: string;
  agencyId: string;
  /** Absent on rows stored before D67 — read as "direct". */
  kind?: MessageThreadKind;
  /** The program site a site group belongs to (null for direct threads). */
  siteId?: string | null;
  subject: string;
  individualId: string | null;
  createdBy: string;
  createdAt: string;
  lastMessageAt: string;
}

/** Stored participant row: one per (thread, staff member). */
export interface MessageParticipantRow {
  threadId: string;
  agencyId: string;
  userId: string;
  addedBy: string | null;
  addedAt: string;
  lastReadAt: string | null;
  hiddenAt: string | null;
}

/** Stored message row. `senderId` is null only for system notes. */
export interface MessageRow {
  id: string;
  threadId: string;
  agencyId: string;
  senderId: string | null;
  kind: MessageKind;
  body: string;
  createdAt: string;
}

export interface MessageParticipantView {
  userId: string;
  fullName: string;
  roleKey: string;
  addedBy: string | null;
  addedAt: string;
  lastReadAt: string | null;
}

export interface MessageView {
  id: string;
  threadId: string;
  senderId: string | null;
  senderName: string;
  kind: MessageKind;
  body: string;
  createdAt: string;
}

export interface MessageThreadView {
  id: string;
  agencyId: string;
  kind: MessageThreadKind;
  siteId: string | null;
  subject: string;
  /** Subject when set, otherwise the other participants' names. */
  title: string;
  individualId: string | null;
  individualName: string | null;
  createdBy: string;
  createdAt: string;
  lastMessageAt: string;
  lastMessagePreview: string;
  lastMessageSenderName: string;
  participants: MessageParticipantView[];
  /** Unread messages for the viewing user (text count, never color alone). */
  unreadCount: number;
  /** Hidden for the viewing user and nothing newer has arrived since. */
  hidden: boolean;
}

export interface MessageThreadDetail extends MessageThreadView {
  messages: MessageView[];
}

/** One staff member the signed-in user may start a conversation with. */
export interface MessageContact {
  userId: string;
  fullName: string;
  roleKey: string;
  roleLabel: string;
}

export function isMessagingRole(roleKey: string): boolean {
  return (MESSAGING_ROLE_KEYS as readonly string[]).includes(roleKey);
}

export function validateMessageBody(body: string): string {
  const text = (body ?? "").trim();
  if (!text) throw new Error("Write a message first.");
  if (text.length > MESSAGE_BODY_MAX) {
    throw new Error(`Messages are limited to ${MESSAGE_BODY_MAX} characters.`);
  }
  return text;
}

export function validateThreadSubject(subject: string | undefined | null): string {
  const text = (subject ?? "").trim();
  if (text.length > THREAD_SUBJECT_MAX) {
    throw new Error(`Subjects are limited to ${THREAD_SUBJECT_MAX} characters.`);
  }
  return text;
}

/** Recipients for a new thread: at least one other person, no dupes, never self. */
export function validateRecipientIds(
  recipientUserIds: string[],
  selfUserId: string,
): string[] {
  const unique = [...new Set(recipientUserIds.filter(Boolean))];
  if (unique.includes(selfUserId)) {
    throw new Error("You are already part of the conversation.");
  }
  if (unique.length === 0) {
    throw new Error("Choose at least one staff member.");
  }
  return unique;
}

/** The visible system note when a participant is added mid-thread. */
export function systemAddedBody(actorName: string, addedName: string): string {
  return `${actorName} added ${addedName} to this conversation.`;
}

/* ------------------------------------------------------------------ */
/* T783 — group names                                                  */
/* ------------------------------------------------------------------ */

/** Three or more people make a conversation a group. */
const GROUP_MIN_PEOPLE = 3;

export const GROUP_NAME_NEEDS_GROUP =
  "Only a group conversation (three or more people) can be renamed.";

/** D67: a house group carries its house's name and is renamed with it. */
export const SITE_GROUP_NAME_MESSAGE =
  "This group is named after the house. Its name changes only when the house is renamed.";

/**
 * Who can rename: anyone in a staff-started group, the same rule that lets
 * anyone in it add a person. Two-person conversations and house groups cannot
 * be renamed. (Enforced again by public.rename_message_thread.)
 */
export function canRenameThread(thread: {
  kind?: MessageThreadKind | null;
  participants: readonly unknown[];
}): boolean {
  return !isSiteGroup(thread) && thread.participants.length >= GROUP_MIN_PEOPLE;
}

/* T839 — leaving a group                                              */

export const GROUP_LEAVE_NEEDS_GROUP =
  "Only a group conversation (three or more people) can be left. You can hide this one instead.";

/** D67: house-group membership follows the house, so nobody leaves by hand. */
export const SITE_GROUP_LEAVE_MESSAGE =
  "House groups follow house assignments. You leave this group when your assignment to or oversight of this house ends.";

/**
 * Who can leave: anyone in a staff-started group (the same groups that can be
 * renamed). Leaving ends the membership; hiding only tidies the person's own
 * list. (Enforced again by public.leave_message_thread.)
 */
export const canLeaveThread = canRenameThread;

/** The visible note a leaver leaves (same words as the database writes). */
export function threadLeftBody(name: string): string {
  return `${name} left this conversation.`;
}

/** A tidy one-line name; "" means "show the people's names instead". */
export function validateGroupName(name: string): string {
  const text = plainText((name ?? "").replace(/[\s\p{Cc}]+/gu, " ")).trim();
  if (text.length > THREAD_SUBJECT_MAX) {
    throw new Error(`Group names are limited to ${THREAD_SUBJECT_MAX} characters.`);
  }
  return text;
}

/** The visible note a rename leaves (same words as the database writes). */
export function threadRenamedBody(actorName: string, name: string): string {
  return name
    ? `${actorName} renamed this group to “${name}”.`
    : `${actorName} removed this group's name.`;
}

/** The start form's name box: a subject for one person, a name for a group. */
export function threadNameField(pickedCount: number) {
  return pickedCount + 1 >= GROUP_MIN_PEOPLE
    ? {
        label: "Group name (optional)",
        placeholder: "For example: Weekend team",
        help: "Everyone in the group sees this name. Anyone in the group can change it later.",
      }
    : { label: "Subject (optional)", placeholder: "What is this conversation about?", help: null };
}

/** Messages arrive for a participant from this instant on (per-participant floor). */
export function readFloor(participant: MessageParticipantRow): string {
  return participant.lastReadAt ?? participant.addedAt;
}

/** Unread = other people's messages newer than the participant's read floor. */
export function unreadMessagesFor(
  messages: MessageRow[],
  participant: MessageParticipantRow,
): MessageRow[] {
  const floor = readFloor(participant);
  return messages.filter(
    (row) =>
      row.kind === "user" &&
      row.senderId !== participant.userId &&
      row.createdAt > floor,
  );
}

/** Unread across a list of conversations: the one number every badge shows. */
export function unreadTotal(threads: ReadonlyArray<{ unreadCount: number }>): number {
  return threads.reduce((sum, thread) => sum + thread.unreadCount, 0);
}

/** "3 unread messages", or null when there are none. */
export function unreadTotalText(total: number): string | null {
  return total > 0 ? `${total} unread message${total === 1 ? "" : "s"}` : null;
}

export function unreadCountFor(
  messages: MessageRow[],
  participant: MessageParticipantRow,
): number {
  return unreadMessagesFor(messages, participant).length;
}

/** The earliest unread message — the anchor of the burst-dedupe key. */
export function firstUnreadMessageId(
  messages: MessageRow[],
  participant: MessageParticipantRow,
): string | null {
  const unread = unreadMessagesFor(messages, participant);
  return unread.length ? unread[0].id : null;
}

/**
 * One bell entry per unread burst per recipient: while any earlier message
 * is still unread, later messages reuse the first unread message's id, so
 * the dedupe key stays stable and the notification layers dedupe.
 */
export function messageDedupeKey(
  threadId: string,
  recipientUserId: string,
  firstUnreadId: string,
): string {
  return dedupeKeyFor("message.received", threadId, recipientUserId, firstUnreadId);
}

export function messagePreview(body: string): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= MESSAGE_PREVIEW_MAX) return flat;
  return `${flat.slice(0, MESSAGE_PREVIEW_MAX - 1)}…`;
}

export function threadTitle(
  subject: string,
  participants: MessageParticipantView[],
  selfUserId: string,
): string {
  const trimmed = plainText(subject).trim();
  if (trimmed) return trimmed;
  const others = participants.filter((row) => row.userId !== selfUserId);
  if (others.length === 0) return "Conversation";
  if (others.length <= 2) return others.map((row) => row.fullName).join(", ");
  return `${others[0].fullName}, ${others[1].fullName} +${others.length - 2} more`;
}

export function sortThreads(views: MessageThreadView[]): MessageThreadView[] {
  return [...views].sort((a, b) =>
    b.lastMessageAt === a.lastMessageAt
      ? b.createdAt.localeCompare(a.createdAt)
      : b.lastMessageAt.localeCompare(a.lastMessageAt),
  );
}

export interface ThreadAssemblyInput {
  thread: MessageThreadRow;
  participants: MessageParticipantRow[];
  /** All messages in the thread, oldest first. */
  messages: MessageRow[];
  nameFor: (userId: string) => string;
  roleFor: (userId: string) => string;
  individualName: string | null;
  selfUserId: string;
}

/** Build the list/detail view of one thread for one viewing participant. */
export function assembleThreadView(input: ThreadAssemblyInput): MessageThreadView {
  const { thread, participants, messages, selfUserId } = input;
  const self = participants.find((row) => row.userId === selfUserId);
  const participantViews: MessageParticipantView[] = participants.map((row) => ({
    userId: row.userId,
    fullName: input.nameFor(row.userId),
    roleKey: input.roleFor(row.userId),
    addedBy: row.addedBy,
    addedAt: row.addedAt,
    lastReadAt: row.lastReadAt,
  }));
  const last = messages.length ? messages[messages.length - 1] : null;
  return {
    id: thread.id,
    agencyId: thread.agencyId,
    kind: thread.kind ?? "direct",
    siteId: thread.siteId ?? null,
    subject: thread.subject,
    title: threadTitle(thread.subject, participantViews, selfUserId),
    individualId: thread.individualId,
    individualName: input.individualName,
    createdBy: thread.createdBy,
    createdAt: thread.createdAt,
    lastMessageAt: thread.lastMessageAt,
    lastMessagePreview: last ? messagePreview(last.body) : "",
    lastMessageSenderName: last
      ? last.kind === "system"
        ? ""
        : input.nameFor(last.senderId ?? "")
      : "",
    participants: participantViews,
    unreadCount: self ? unreadCountFor(messages, self) : 0,
    hidden: Boolean(
      self?.hiddenAt && self.hiddenAt >= thread.lastMessageAt,
    ),
  };
}

/**
 * Everyone a conversation shows by name: the people in it and the people who
 * wrote in it, who may have left since (T839).
 */
export function threadPeopleIds(
  participants: ReadonlyArray<Pick<MessageParticipantRow, "userId">>,
  messages: ReadonlyArray<Pick<MessageRow, "senderId">>,
): string[] {
  return [...new Set([
    ...participants.map((row) => row.userId),
    ...messages.flatMap((row) => (row.senderId ? [row.senderId] : [])),
  ])];
}

export function assembleMessageViews(
  messages: MessageRow[],
  nameFor: (userId: string) => string,
): MessageView[] {
  return messages.map((row) => ({
    id: row.id,
    threadId: row.threadId,
    senderId: row.senderId,
    senderName: row.kind === "system" ? "" : nameFor(row.senderId ?? ""),
    kind: row.kind,
    // The app composes system notes; names in them show plainly.
    body: row.kind === "system" ? plainText(row.body) : row.body,
    createdAt: row.createdAt,
  }));
}

/** T2: the one sentence a failed conversation start shows (detail is logged). */
export const CONVERSATION_START_FAILED = "Couldn't start that conversation. Please try again.";

/** Site groups manage their own membership (D67); nobody adds by hand. */
export const SITE_GROUP_MANAGED_MESSAGE =
  "House groups follow house assignments. To add someone, give them an assignment to this house.";

export function isSiteGroup(thread: { kind?: MessageThreadKind | null }): boolean {
  return thread.kind === "site_group";
}

/** Why someone is in a house group (mirrors private.site_group_reason). */
export type SiteGroupReason = "home" | "assignment" | "oversight";

/**
 * Roles whose oversight scope covers every site in their agency (T489, D66
 * Therap parity: oversight counts as site staff). Mirrors the role branch of
 * private.can_read_site for the PM/HM oversight the ruling names; a house
 * manager's oversight is their home house plus assignments, which the rule
 * already counts.
 */
export const SITE_OVERSIGHT_ROLE_KEYS: readonly string[] = ["program_manager"];

type SiteGroupRuleInput = {
  site: { id: string; agencyId: string };
  memberships: Array<{
    agencyId: string;
    userId: string;
    siteId: string | null;
    expiresOn: string | null;
    /** Agency role key (falls back to `role`). Needed for oversight. */
    roleKey?: string | null;
    role?: string | null;
  }>;
  assignments: Array<{
    agencyId: string;
    userId: string;
    individualId: string | null;
    siteId: string | null;
    startsOn: string;
    endsOn: string | null;
  }>;
  /** Central-day ISO date (YYYY-MM-DD). */
  today: string;
  /** Profile active + role can use messaging (auditors never). */
  isEligible: (userId: string) => boolean;
};

/**
 * D67 + T489 — the site staff-group membership rule (TS mirror of
 * private.site_group_reason / site_group_member in 20261218100000). A
 * person belongs to a site's group when their membership in the site's
 * agency is current, their role can use messaging, and:
 *   - the site is their HOME house, or
 *   - they hold a current HOUSE-LEVEL assignment to it (individual_id null,
 *     startsOn <= today <= endsOn; person-level assignments do not count), or
 *   - they OVERSEE it: a program manager oversees every site in the agency.
 * Returns a map of member user id → reason.
 */
export function siteGroupMemberReasons(input: SiteGroupRuleInput): Map<string, SiteGroupReason> {
  const { site, today } = input;
  const reasons = new Map<string, SiteGroupReason>();
  for (const membership of input.memberships) {
    if (membership.agencyId !== site.agencyId) continue;
    if (membership.expiresOn && membership.expiresOn < today) continue;
    if (!input.isEligible(membership.userId)) continue;
    const roleKey = membership.roleKey ?? membership.role ?? "";
    if (membership.siteId === site.id) {
      reasons.set(membership.userId, "home");
      continue;
    }
    const assigned = input.assignments.some(
      (row) =>
        row.agencyId === site.agencyId &&
        row.userId === membership.userId &&
        row.individualId === null &&
        row.siteId === site.id &&
        row.startsOn <= today &&
        (!row.endsOn || row.endsOn >= today),
    );
    if (assigned) reasons.set(membership.userId, "assignment");
    else if (SITE_OVERSIGHT_ROLE_KEYS.includes(roleKey)) reasons.set(membership.userId, "oversight");
  }
  return reasons;
}

export function siteGroupMemberIds(input: SiteGroupRuleInput): string[] {
  return [...siteGroupMemberReasons(input).keys()].sort();
}

/** Activity wording for why someone joined (matches the hosted log). */
export function siteGroupReasonLabel(reason: SiteGroupReason): string {
  if (reason === "home") return "home house";
  if (reason === "assignment") return "house assignment";
  return "house oversight";
}

/**
 * T489 — the inbox's house-group sentence, honest for every seat. It only
 * promises a group the viewer actually has in their list; a seat that works
 * at no house and oversees none (or whose list is still loading) is never
 * told a group "is set up for you".
 */
export function houseGroupIntroText(
  threads: ReadonlyArray<{ kind?: MessageThreadKind | null }> | null,
): string {
  if (threads === null) return "";
  const groups = threads.filter((thread) => thread.kind === "site_group").length;
  if (groups === 1) {
    return "Your house group is set up for you and includes everyone who works at or oversees that house.";
  }
  if (groups > 1) {
    return "Your house groups are set up for you. Each includes everyone who works at or oversees that house.";
  }
  return "No house group is in your list. House groups are set up automatically for staff who work at or oversee a house.";
}

/** The group's own description (who is in it, how they join and leave). */
export const HOUSE_GROUP_MEMBERSHIP_NOTE =
  "People join this group when they start working at or overseeing this house and leave when that assignment or oversight ends. New members can read earlier messages.";

/** Visible notes when the system changes a site group's membership. */
export function siteGroupJoinedBody(name: string): string {
  return `${name} joined this house group.`;
}

export function siteGroupLeftBody(name: string): string {
  return `${name} left this house group.`;
}

/* ------------------------------------------------------------------ */
/* T594 — conversation and message search                              */
/* ------------------------------------------------------------------ */

/** Message-body search waits for this many characters. */
export const MESSAGE_SEARCH_MIN = 2;
/** At most this many matching messages come back, newest first. */
export const MESSAGE_SEARCH_LIMIT = 50;
const MESSAGE_SEARCH_MAX_QUERY = 100;
const SNIPPET_RADIUS = 60;

/** One message that matched a search, with enough to open it. */
export interface MessageSearchHit {
  threadId: string;
  threadTitle: string;
  messageId: string;
  senderName: string;
  /** A short window of the message around the first match. */
  snippet: string;
  createdAt: string;
}

/** Trimmed, single-spaced, capped search text ("" = no search). */
export function normalizeSearchQuery(query: string): string {
  return (query ?? "").replace(/\s+/g, " ").trim().slice(0, MESSAGE_SEARCH_MAX_QUERY);
}

/**
 * Conversation filter for the inbox list: the title, the people in it, the
 * Individual it is about, and the latest message. Case-insensitive; an
 * empty query keeps every thread.
 */
export function filterThreads<T extends MessageThreadView>(threads: T[], query: string): T[] {
  const q = normalizeSearchQuery(query).toLowerCase();
  if (!q) return threads;
  return threads.filter((thread) =>
    [
      thread.title,
      thread.subject,
      thread.individualName ?? "",
      thread.lastMessagePreview,
      thread.lastMessageSenderName,
      ...thread.participants.map((row) => row.fullName),
    ].some((field) => (field ?? "").toLowerCase().includes(q)),
  );
}

/** The refusal both APIs raise for a conversation that is gone or not yours. */
export const CONVERSATION_NOT_FOUND = "Conversation not found.";

/**
 * PR #523 review: only a definite "not found / not yours" answer should
 * turn a conversation link into the list. A network blip or a server
 * hiccup keeps the link (and offers Try again) instead of losing it.
 */
export function isConversationGone(err: unknown): boolean {
  return err instanceof Error && err.message === CONVERSATION_NOT_FOUND;
}

/**
 * T621 (PR #520 retest): why a conversation matched the search, when the
 * row does not already show it. A person's name used to match every
 * conversation they are in ("8 conversations, 0 messages") with nothing on
 * the rows to say so. Returns null when the visible title, latest message
 * or "About …" line already explains the match.
 */
export function threadMatchReason(thread: MessageThreadView, query: string): string | null {
  const q = normalizeSearchQuery(query).toLowerCase();
  if (!q) return null;
  const has = (field: string | null | undefined) => (field ?? "").toLowerCase().includes(q);
  if (has(thread.title) || has(thread.lastMessagePreview) || has(thread.lastMessageSenderName)) {
    return null;
  }
  if (has(thread.individualName)) return null;
  const people = thread.participants.map((row) => row.fullName).filter((name) => has(name));
  if (people.length > 0) {
    return `${people.join(", ")} ${people.length > 1 ? "are" : "is"} in this conversation`;
  }
  if (has(thread.subject)) return `Subject: ${thread.subject}`;
  return null;
}

/** A one-line window of the body around the first match ("…before match after…"). */
export function searchSnippet(body: string, query: string): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  const q = normalizeSearchQuery(query).toLowerCase();
  const at = q ? flat.toLowerCase().indexOf(q) : -1;
  if (at === -1) return messagePreview(flat);
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(flat.length, at + q.length + SNIPPET_RADIUS);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

/** Escapes LIKE wildcards so a typed % or _ matches itself. */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Turns matching message rows into search hits, limited to the threads the
 * viewer can see (their visible inbox), staff messages only (system notes
 * are not searchable content), newest first.
 */
export function messageSearchHits(
  threads: MessageThreadView[],
  messages: ReadonlyArray<Pick<MessageRow, "id" | "threadId" | "senderId" | "kind" | "body" | "createdAt">>,
  query: string,
  /** Names people who wrote and have since left (T839); "" when unknown. */
  nameFor: (userId: string) => string = () => "",
  limit = MESSAGE_SEARCH_LIMIT,
): MessageSearchHit[] {
  const q = normalizeSearchQuery(query).toLowerCase();
  if (q.length < MESSAGE_SEARCH_MIN) return [];
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return messages
    .filter((row) => row.kind === "user" && byId.has(row.threadId))
    .filter((row) => row.body.toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
    .map((row) => {
      const thread = byId.get(row.threadId)!;
      const sender = thread.participants.find((person) => person.userId === row.senderId);
      return {
        threadId: row.threadId,
        threadTitle: thread.title,
        messageId: row.id,
        senderName: sender?.fullName || nameFor(row.senderId ?? "") || "Staff member",
        snippet: searchSnippet(row.body, query),
        createdAt: row.createdAt,
      };
    });
}
