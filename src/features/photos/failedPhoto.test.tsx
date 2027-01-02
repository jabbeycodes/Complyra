/**
 * A picture that fails to load shows initials. Its link is kept for an hour,
 * so the avatar has to say it failed, or the next reload would hand back the
 * same address and the initials would stay.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { PhotoLinks } from "../../data/photoLinks";

const before_ = new Map<string, PropertyDescriptor | undefined>();
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
before(() => {
  for (const [name, value] of Object.entries({
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    before_.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
});
after(() => {
  for (const [name, old] of before_) {
    if (old) Object.defineProperty(globalThis, name, old);
    else delete (globalThis as Record<string, unknown>)[name];
  }
  dom.window.close();
});

for (const which of ["Avatar", "PersonAvatar"]) {
  test(`${which} shows initials for a picture that failed, and its link is signed again`, async () => {
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { Avatar } = await import("../../components");
    const { PersonAvatar } = await import("../mobile/MobilePeopleList");
    const links = new PhotoLinks();
    let signed = 0;
    const sign = async (paths: string[]) => new Map(paths.map((path) => [path, `https://files.test/${which}/${path}?token=${++signed}`]));
    const src = (await links.read(["one.jpg"], sign)).get("one.jpg")!;
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(which === "Avatar"
      ? createElement(Avatar, { name: "Person One", src })
      : createElement(PersonAvatar, { person: { name: "Person One", initials: "PO", color: "purple", photoUrl: src } })));
    assert.equal(host.querySelector("img")?.getAttribute("src"), src);
    await act(async () => { host.querySelector("img")!.dispatchEvent(new dom.window.Event("error")); });
    assert.equal(host.querySelector("img"), null);
    assert.match(host.textContent ?? "", /PO/);
    assert.notEqual((await links.read(["one.jpg"], sign)).get("one.jpg"), src);
    await act(async () => root.unmount());
  });
}
