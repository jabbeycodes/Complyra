import { Fragment } from "react";

/**
 * An address, a file name or a setting key, with places a narrow screen may
 * wrap it: before "@" and after "_" or "-". Without them the browser cuts
 * wherever the line ends ("christopher@exa / mple.com").
 */
export const softBreaks = (text: string) =>
  text.split(/(@?[^@_-]+[_-]*)/).filter(Boolean).map((part, index) =>
    <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>);
