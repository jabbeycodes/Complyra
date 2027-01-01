/**
 * Scores & what they mean — the plain-language guide to every score in
 * the platform (founder build, 2026-12-10). Lives with the Employee Hub
 * (its own route, #/scores; the Hub header links here) and renders the
 * same way on desktop, phone width, and inside the phone shell's My Hub:
 * one component, no platform fork.
 *
 * All copy comes from scoresGuide.ts, which derives it from the scoring
 * code itself. This file only lays it out.
 *
 * ONE GUIDE, ONE COPY (T174): the #/scores page and the phone's My Hub
 * both render ScoresGuideView with the same standard figures and the same
 * intro line, so the two entry points can never drift apart again.
 */
import { useEffect } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Gauge,
  GraduationCap,
  Home,
  ShieldCheck,
  Star,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { PageHeading } from "../../components";
import { openAtSection } from "../../navigation/scrollPlace";
import { sectionClickHandler } from "../sectionLinks";
import {
  PART_HEADINGS,
  SCORES_GUIDE_DESCRIPTION,
  SCORES_GUIDE_INTRO,
  SCORES_GUIDE_TITLE,
  guideFactsFrom,
  scoresGuideSections,
  type GuideFacts,
  type GuideSection,
  type GuideSectionId,
} from "./scoresGuide";
import "./scoresGuide.css";

/** The standard settings the guide states (see SCORES_GUIDE_INTRO). */
const STANDARD_FACTS: GuideFacts = guideFactsFrom();

const SECTION_ICONS: Partial<Record<GuideSectionId, LucideIcon>> = {
  readiness: ShieldCheck,
  training: GraduationCap,
  dashboard: Gauge,
  house: Home,
  "qa-audit": ClipboardCheck,
  points: Star,
};

/** Status words always travel with an icon, never colour alone. */
const TERM_ICONS: Record<string, { icon: LucideIcon; tone: string }> = {
  Current: { icon: CheckCircle2, tone: "good" },
  "In place": { icon: CheckCircle2, tone: "good" },
  "Due soon": { icon: AlertTriangle, tone: "due" },
  "Due / in review": { icon: Clock, tone: "due" },
  "Pending review": { icon: Clock, tone: "due" },
  Upcoming: { icon: Clock, tone: "due" },
  "Missing or expired": { icon: XCircle, tone: "missing" },
  "Missing or overdue": { icon: XCircle, tone: "missing" },
  "Critical failure": { icon: XCircle, tone: "missing" },
};

function SectionBody({ section, level }: { section: GuideSection; level: 2 | 3 }) {
  const Heading = level === 2 ? "h2" : "h3";
  const Sub = level === 2 ? "h3" : "h4";
  const Icon = SECTION_ICONS[section.id];
  return (
    <section
      id={section.anchor}
      className={level === 2 ? "scores-guide-section" : "scores-guide-subsection"}
      aria-labelledby={`${section.anchor}-title`}
    >
      <Heading id={`${section.anchor}-title`} className="scores-guide-title">
        {Icon && <Icon size={22} aria-hidden="true" />}
        {section.title}
      </Heading>
      <p className="scores-guide-lead">{section.lead}</p>
      <p className="scores-guide-seen">
        <strong>Where you see it:</strong> {section.seenOn}
      </p>
      {section.parts.map((part) => (
        <div key={part.kind} className="scores-guide-part" data-part={part.kind}>
          <Sub>{PART_HEADINGS[part.kind]}</Sub>
          <ul>
            {part.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ))}
      {section.quotes.map((quote) => (
        <figure key={quote.where} className="scores-guide-quote">
          <figcaption>{quote.where}</figcaption>
          <blockquote>{quote.text}</blockquote>
        </figure>
      ))}
      {section.terms.length > 0 && (
        <dl className="scores-guide-terms">
          {section.terms.map((term) => {
            const mark = TERM_ICONS[term.term];
            const MarkIcon = mark?.icon;
            return (
              <div key={term.term}>
                <dt className={mark ? `tone-${mark.tone}` : undefined}>
                  {MarkIcon && <MarkIcon size={16} aria-hidden="true" />}
                  {term.term}
                </dt>
                <dd>{term.meaning}</dd>
              </div>
            );
          })}
        </dl>
      )}
      {section.lists?.map((list) => (
        <div key={list.title} className="scores-guide-part scores-guide-list">
          <Sub>{list.title}</Sub>
          <ul>
            {list.items.map((item) => (
              <li key={item}>
                <XCircle size={16} aria-hidden="true" className="tone-missing" /> {item}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {section.children?.map((child) => (
        <SectionBody key={child.id} section={child} level={3} />
      ))}
    </section>
  );
}

/**
 * The guide body. Every entry point renders this with the standard figures;
 * `facts` is injectable for tests only.
 */
export function ScoresGuideView({
  facts = STANDARD_FACTS,
  initialAnchor,
  onBack,
  backLabel = "Back to Employee Hub",
}: {
  facts?: GuideFacts;
  /** Scroll here once rendered (the phone shell's deep link). */
  initialAnchor?: string | null;
  onBack?: () => void;
  backLabel?: string;
}) {
  const sections = scoresGuideSections(facts);
  useEffect(() => {
    if (initialAnchor) openAtSection(initialAnchor);
  }, [initialAnchor]);
  const contents = sections.flatMap((s) => [s, ...(s.children ?? [])]);
  return (
    <div className="scores-guide">
      {onBack && (
        <button type="button" className="scores-guide-back" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" /> {backLabel}
        </button>
      )}
      <PageHeading
        eyebrow="Employee Hub"
        title={SCORES_GUIDE_TITLE}
        description={SCORES_GUIDE_DESCRIPTION}
      />
      <p className="scores-guide-note">{SCORES_GUIDE_INTRO}</p>
      <nav className="scores-guide-toc" aria-label="Scores in this guide">
        <ul>
          {contents.map((s) => (
            <li key={s.id}>
              <a href={`#${s.anchor}`} onClick={sectionClickHandler(s.anchor)}>
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {sections.map((section) => (
        <SectionBody key={section.id} section={section} level={2} />
      ))}
    </div>
  );
}

/** The routed page (#/scores). */
export default function ScoresGuidePage({ onBack }: { onBack?: () => void }) {
  return <ScoresGuideView onBack={onBack} />;
}
