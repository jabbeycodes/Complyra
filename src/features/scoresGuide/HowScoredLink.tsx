/**
 * "How is this scored?" — the affordance beside every score display. It
 * opens the matching section of Scores & what they mean.
 *
 * A real link (href `#/scores#<anchor>`, so copy-link and middle-click
 * work): the app router opens the guide page and scrolls to the section.
 * Shells that host the guide themselves (the phone's My Hub) pass
 * `onOpen` to keep the person inside the shell instead.
 */
import { CircleHelp } from "lucide-react";
import { scoresGuideHref, type GuideSectionId } from "./scoresGuide";
import "./scoresGuide.css";

export default function HowScoredLink({
  section,
  onOpen,
  label = "How is this scored?",
  className,
}: {
  /** The section to open; omit for the top of the guide. */
  section?: GuideSectionId;
  onOpen?: (section: GuideSectionId | undefined) => void;
  label?: string;
  className?: string;
}) {
  return (
    <a
      className={`how-scored-link${className ? ` ${className}` : ""}`}
      href={scoresGuideHref(section)}
      data-guide-section={section ?? "top"}
      onClick={
        onOpen
          ? (event) => {
              event.preventDefault();
              onOpen(section);
            }
          : undefined
      }
    >
      <CircleHelp size={16} aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
