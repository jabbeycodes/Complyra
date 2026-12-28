/** Select all of an element's text, for when the browser refuses to copy. */
export function selectText(element: HTMLElement | null) {
  if (element) window.getSelection()?.selectAllChildren(element);
}
