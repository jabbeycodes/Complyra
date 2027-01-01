/**
 * T783 / T784 — the real desktop and phone inboxes over the real LocalApi:
 * a group is renamed from the conversation; a message that arrives while the
 * inbox is open shows on its row as well as on the badge; and the phone's
 * way to Messages carries the count. T839: a group can be left.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/messaging/groupNameAndLiveUnread.test.tsx
 */
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

describe("group names and live unread", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "CustomEvent", "sessionStorage", "requestAnimationFrame", "cancelAnimationFrame", "MutationObserver", "HTMLFieldSetElement", "HTMLInputElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLAnchorElement", "ShadowRoot", "DocumentFragment", "NodeFilter", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent"] as const) {
      Object.defineProperty(globalThis, name, {
        value: name === "window" ? dom.window : dom.window[name], configurable: true, writable: true,
      });
    }
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });
    dom.window.Element.prototype.scrollIntoView = () => {};
    // What the shared confirm dialog needs and jsdom lacks (as ConfirmDialog.test.tsx).
    Object.defineProperty(globalThis, "getComputedStyle", { value: dom.window.getComputedStyle.bind(dom.window), configurable: true, writable: true });
    Object.assign(dom.window.HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
    Object.assign(dom.window.Element.prototype, { getAnimations: () => [], checkVisibility: () => true });
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    dom.window.document.head.append(Object.assign(dom.window.document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }));
    Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} unobserve() {} disconnect() {} }, configurable: true, writable: true });
    rtl = await import("@testing-library/react");
  });
  afterEach(() => rtl.cleanup());
  after(() => dom.window.close());

  async function inbox(layout: "desktop" | "phone", username = DEMO_ADMIN_USERNAME) {
    const store = new MemoryStore(structuredClone(createEvergreenSeed()));
    const api = new LocalApi(store);
    const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    const others = (await api.listMessageContacts()).slice(0, 2).map((row) => row.userId);
    const id = await api.createMessageThread({ recipientUserIds: others, body: "Who is on Saturday?" });
    for (const row of await api.listMessageThreads()) await api.markThreadRead(row.id);
    /** Another person's message lands, as it would from their own device. */
    let arrivals = 0;
    const arrive = (body: string) => {
      const createdAt = new Date(Date.now() + 60_000 * ++arrivals).toISOString();
      store.db.messages!.push({
        id: `in-${arrivals}`, threadId: id, agencyId: session.agencyId, senderId: others[0], kind: "user", body, createdAt,
      });
      store.db.messageThreads!.find((row) => row.id === id)!.lastMessageAt = createdAt;
    };
    const { DataContext } = await import("../../data/DataProvider");
    const { useMessageUnread } = await import("./useMessageUnread");
    const { default: MessagesPage } = await import("./MessagesPage");
    const { default: MobileMessages } = await import("../mobile/MobileMessages");
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const value = { api, session, workspace: { individuals: [] } } as unknown as import("../../data/DataProvider").DataContextValue;
    const state = { badge: -1 };
    function Inbox() {
      const [threadId, setThreadId] = React.useState<string | null>(null);
      state.badge = useMessageUnread();
      const route = { threadId, onThreadChange: (next: string | null) => setThreadId(next) };
      return layout === "desktop" ? <MessagesPage {...route} />
        : <MobileMessages {...route} api={api} session={session} individuals={[]} />;
    }
    const view = rtl.render(<DataContext.Provider value={value}><ConfirmDialogHost /><Inbox /></DataContext.Provider>);
    const selector = layout === "desktop" ? "button.message-thread-row" : "button.msh-row";
    const rows = () => [...view.container.querySelectorAll<HTMLButtonElement>(selector)];
    await rtl.waitFor(() => assert.ok(rows().some((row) => row.textContent!.includes("Who is on Saturday?"))));
    /** What the 60-second poll does, without the wait. */
    const poll = () => rtl.act(async () => { dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")); });
    return { api, id, view, rows, arrive, poll, state };
  }

  for (const layout of ["desktop", "phone"] as const) {
    it(`${layout}: rename a group from its conversation`, async () => {
      const { view, rows } = await inbox(layout);
      rtl.fireEvent.click(rows().find((row) => row.textContent!.includes("Who is on Saturday?"))!);
      rtl.fireEvent.click(await view.findByRole("button", { name: "Rename group" }));
      const box = await view.findByRole("textbox", { name: "Group name" });
      assert.equal(document.activeElement, box, "typing can start at once");
      rtl.fireEvent.change(box, { target: { value: "Weekend team" } });
      rtl.fireEvent.click(view.getByRole("button", { name: "Save name" }));
      await view.findByRole("heading", { name: "Weekend team", level: layout === "desktop" ? 2 : 3 });
      const stream = view.container.querySelector(layout === "desktop" ? ".message-stream" : ".msh-msg-stream")!;
      assert.match(stream.textContent!, /renamed this group to “Weekend team”/);
      assert.equal(view.queryByRole("textbox", { name: "Group name" }), null);
      assert.equal(document.activeElement, view.getByRole("button", { name: "Rename group" }));
    });

    it(`${layout}: leave a group, after a confirm step; Hide stays its own option`, async () => {
      const { api, id, view, rows } = await inbox(layout);
      const row = () => rows().find((item) => item.textContent!.includes("Who is on Saturday?"));
      rtl.fireEvent.click(row()!);
      const leave = await view.findByRole("button", { name: "Leave group" });
      assert.ok(view.getByRole("button", { name: "Hide conversation" }));
      rtl.fireEvent.click(leave);
      const ask = await view.findByRole("alertdialog", { name: "Leave this group?" });
      assert.match(ask.textContent!, /keeps the messages, including yours/);
      rtl.fireEvent.click(rtl.within(ask).getByRole("button", { name: "Stay in group" }));
      await rtl.waitFor(() => assert.ok(!view.queryByRole("alertdialog")));
      assert.ok((await api.listMessageThreads()).some((thread) => thread.id === id), "staying changes nothing");

      rtl.fireEvent.click(leave);
      const again = await view.findByRole("alertdialog", { name: "Leave this group?" });
      rtl.fireEvent.click(rtl.within(again).getByRole("button", { name: "Leave group" }));
      await rtl.waitFor(() => assert.ok(!view.queryByRole("button", { name: "Leave group" })));
      await rtl.waitFor(() => assert.ok(!row(), "it is gone from the list"));
      await assert.rejects(api.getMessageThread(id), { message: "Conversation not found." });
    });

    it(`${layout}: a house group says why it has no rename`, async () => {
      const { api, view, rows } = await inbox(layout, DEMO_DSP_USERNAME);
      const house = (await api.listMessageThreads()).find((row) => row.kind === "site_group")!;
      rtl.fireEvent.click(rows().find((row) => row.textContent!.includes("House group") && row.textContent!.includes(house.title))!);
      await view.findByText(/named after the house/);
      assert.equal(view.queryByRole("button", { name: "Rename group" }), null);
      assert.equal(view.queryByRole("button", { name: "Leave group" }), null);
      assert.match(view.container.textContent!, /leave when that assignment or oversight ends/);
    });

    it(`${layout}: a message that arrives while the list is open marks its row and the badge; opening clears both`, async () => {
      const { view, rows, arrive, poll, state } = await inbox(layout);
      assert.equal(state.badge, 0);
      arrive("Can you swap?");
      await poll();
      const row = () => rows().find((item) => item.textContent!.includes("Can you swap?"));
      await rtl.waitFor(() => assert.match(row()?.textContent ?? "", /Unread · 1/));
      assert.equal(state.badge, 1);
      assert.ok(view.getByText("1 unread message"));
      rtl.fireEvent.click(row()!);
      await rtl.waitFor(() => assert.equal(state.badge, 0));
    });

    it(`${layout}: a message for the open conversation appears in it and is read, keeping the typed reply`, async () => {
      const { api, id, view, rows, arrive, poll, state } = await inbox(layout);
      rtl.fireEvent.click(rows().find((row) => row.textContent!.includes("Who is on Saturday?"))!);
      const box = await view.findByRole("textbox", { name: layout === "desktop" ? "Reply" : "Write a reply" });
      rtl.fireEvent.change(box, { target: { value: "Half a rep" } });
      arrive("I am on.");
      await poll();
      const stream = layout === "desktop" ? ".message-stream" : ".msh-msg-stream";
      await rtl.waitFor(() => assert.match(view.container.querySelector(stream)!.textContent!, /I am on\./));
      await rtl.waitFor(() => assert.equal(state.badge, 0));
      assert.equal((await api.listMessageThreads()).find((row) => row.id === id)!.unreadCount, 0);
      assert.equal((box as HTMLTextAreaElement).value, "Half a rep");
    });

    it(`${layout}: Cancel closes a new conversation and clears what was started`, async () => {
      const { view } = await inbox(layout);
      const message = () => view.getByPlaceholderText("Write the first message…") as HTMLTextAreaElement;
      rtl.fireEvent.click(view.getByRole("button", { name: "New conversation" }));
      rtl.fireEvent.change(message(), { target: { value: "Never mind" } });
      rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }));
      assert.equal(view.queryByPlaceholderText("Write the first message…"), null);
      const opener = view.getByRole("button", { name: "New conversation" });
      await rtl.waitFor(() => assert.equal(document.activeElement, opener));
      rtl.fireEvent.click(opener);
      assert.equal(message().value, "");
    });
  }

  it("phone bottom bar: More carries the Messages count, in words, without changing its name", async () => {
    const { default: BottomNavPill } = await import("../mobile/BottomNavPill");
    const pill = (messageCount: number) => (
      <BottomNavPill items={[{ id: "home", label: "Home" }, { id: "more", label: "More" }]} activeId="home"
        taskCount={0} messageCount={messageCount} onSelect={() => {}} />
    );
    const view = rtl.render(pill(120));
    const more = view.getByRole("button", { name: "More", description: "120 unread messages" });
    assert.match(more.textContent!, /99\+/);
    view.rerender(pill(0));
    assert.equal(view.getByRole("button", { name: "More" }).textContent, "More");
  });

  it("phone More list: the Messages row says how many are unread", async () => {
    const { MoreSheet } = await import("../mobile/MobileShell");
    const view = rtl.render(
      <MoreSheet tiles={[{ id: "messages", label: "Messages", hint: "Staff conversations" }, { id: "reports", label: "Reports", hint: "Print" }]}
        currentTile={null} userName="Staff" messageCount={3} onTile={() => {}} onDesktopView={() => {}} onSignOut={() => {}} onClose={() => {}} />,
    );
    assert.match(view.getByRole("button", { name: /^Messages/ }).textContent!, /Unread · 3/);
    assert.doesNotMatch(view.getByRole("button", { name: /^Reports/ }).textContent!, /Unread/);
  });
});
