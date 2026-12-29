import {
  isReceipt,
  itemSignature,
  lateReceiptNote,
  packetTimestamp,
  type DisplaySigner,
  type PacketChoices,
  type PacketSection,
  type PacketSnapshot,
} from './consentPacketContent.ts';
import {
  PacketLayout,
  type PacketBrand,
  type PacketPdfDocument,
} from './packetLayout.ts';

const SECTIONS: Array<{ title: string; keys: string[] }> = [
  {
    title: 'Service and treatment decisions',
    keys: [
      'participation',
      'photograph',
      'medications',
      'emergency',
      'outings',
      'law_enforcement',
    ],
  },
  { title: 'Health information exchange', keys: ['information'] },
  { title: 'Rights information and questions', keys: ['rights'] },
  { title: 'Public media choices', keys: ['media'] },
];

/**
 * Draw the consent choices packet as a formatted print document: branded
 * header (agency logo + name, ComplyRer logo), a two-column fact block,
 * one headed section per page with drawn checkbox squares for unrecorded
 * choices, a bordered Signatures box per section, and the Complyrer record
 * footer — mark, copy version, and "Page X of Y" — on every page.
 *
 * Shared by the browser builder (`src/pdf/consentPacketPdf.ts`) and the
 * public signing edge function, which passes its own server-side jsPDF —
 * both renderers satisfy {@link PacketPdfDocument}, so both draw this same
 * document. `brand` is optional: the edge path has no agency logo, so it
 * gets the name-only header. All packet copy, statuses, and recorded-choice
 * semantics are unchanged from the original text layout.
 */
export function drawConsentPacket(
  pdf: PacketPdfDocument,
  snapshot: PacketSnapshot,
  choices?: PacketChoices | null,
  signer?: DisplaySigner | null,
  brand?: Pick<PacketBrand, 'logoDataUrl' | 'complyrerLogoDataUrl'> | null,
) {
  const layout = new PacketLayout(pdf, {
    agencyName: snapshot.agencyName,
    copyVersion: snapshot.copyVersion,
    logoDataUrl: brand?.logoDataUrl ?? null,
    complyrerLogoDataUrl: brand?.complyrerLogoDataUrl,
  });

  if (snapshot.sections) {
    drawSections(layout, snapshot, snapshot.sections, choices, signer);
    layout.stampFooters();
    return pdf;
  }

  // Packets prepared before sections were signed separately print as they were.
  layout.firstPageHeader();
  layout.title('Consent choices and signature record');
  layout.facts([
    ['Individual', snapshot.individualName],
    ['Agency', snapshot.agencyName],
    ['Expected signer', snapshot.signerName],
    ['Effective', snapshot.effectiveOn],
    ['Expiry/review', snapshot.reviewOn],
  ]);
  layout.body(
    'This packet records separate decisions. A No answer or no media permission is a recorded decision, not permission to proceed. Keep a copy of the completed packet.',
  );
  layout.body(
    'Packet contents: service decisions, health information exchange, rights information, and public media choices. Each section has its own signature record.',
  );

  SECTIONS.forEach((section, sectionIndex) => {
    layout.addPage();
    layout.sectionHeading(`${sectionIndex + 1}. ${section.title}`, 15);
    for (const key of section.keys) {
      const item = snapshot.items.find((entry) => entry.key === key)!;
      layout.itemHeading(item.label);
      layout.body(item.text);
      if (key === 'information') {
        for (const scope of snapshot.healthScope) layout.body(`- ${scope}`);
      }
      if (choices) {
        layout.body(`Recorded choice: ${choices[key]}`);
      } else if (key === 'media') {
        layout.choiceBoxes([
          'Full permission',
          'Group photographs only',
          'No permission',
        ]);
      } else {
        layout.choiceBoxes(['Yes', 'No']);
      }
    }
    layout.signatureBlock(
      signer
        ? {
            printedName: signer.printedName,
            signature: signer.signature,
            authority: signer.authority,
            authorityOther: signer.authorityOther,
            witness: signer.witness,
            signedOn: signer.signedOn,
          }
        : null,
    );
  });

  if (signer) {
    layout.body(
      'The signer confirmed these choices and agreed that the entered signature records their intent for each section above.',
    );
  }

  layout.stampFooters();
  return pdf;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function day(iso: string): string {
  const [year, month, date] = iso.split('-').map(Number);
  return MONTHS[month - 1] ? `${MONTHS[month - 1]} ${date}, ${year}` : iso;
}

const YES_NO = ['Yes', 'No'];
const MEDIA_OPTIONS = ['Full permission', 'Group photographs only', 'No permission'];
const CHOICE_LABELS: Record<string, string> = {
  yes: 'Yes', no: 'No', full: MEDIA_OPTIONS[0], group: MEDIA_OPTIONS[1], none: MEDIA_OPTIONS[2],
};

/** Heights of {@link PacketLayout} blocks, in mm, for keeping them together. */
const ITEM_HEADING = 7.5;
const ANSWER_ROW = 9;
const SIGNATURE_BLOCK = 78;

function drawSections(
  layout: PacketLayout,
  snapshot: PacketSnapshot,
  sections: readonly PacketSection[],
  choices?: PacketChoices | null,
  signer?: DisplaySigner | null,
) {
  const late = signer?.lateReceipt;
  const filed = !!signer;
  const collected = (section: PacketSection) =>
    // The link signs every decision section at once; a late receipt adds only its own.
    filed && (section.kind === 'decisions' && (!signer.sections || !!late) || !!signer.sections?.[section.key]);
  const signedByLine = (section: PacketSection) => {
    const own = signer?.sections?.[section.key];
    const line = isReceipt(own) && own.outcome === 'unable'
      ? `Individual unable to sign. Witness: ${own.witness}`
      : `Signed by: ${section.signedBy}`;
    return isReceipt(own) && late ? `${line}. Added after filing, ${packetTimestamp(late.recordedAt)}` : line;
  };
  layout.firstPageHeader();
  layout.title('Annual Rights & Consents packet');
  layout.facts([
    ['Individual', snapshot.individualName],
    ['Agency', snapshot.agencyName],
    ['Expected signer', snapshot.signerName],
    ['Effective', day(snapshot.effectiveOn)],
    ['Expiry/review', day(snapshot.reviewOn)],
  ]);
  layout.sectionHeading('What to sign');
  layout.body('Each section is answered and signed on its own. A No answer or no media permission is a recorded decision, not permission to proceed.');
  layout.checklist(sections.map((section, index) => ({
    title: `${index + 1}. ${section.title}`,
    detail: signedByLine(section),
    done: collected(section),
  })));
  layout.sectionHeading('Return');
  layout.body(`Return every signed page to ${snapshot.agencyName}. Keep a copy of the completed packet.`);

  sections.forEach((section, index) => {
    layout.running = {
      left: `${snapshot.individualName} - ${day(snapshot.effectiveOn)} to ${day(snapshot.reviewOn)}`,
      right: `Section ${index + 1} of ${sections.length}`,
    };
    layout.addPage();
    layout.sectionHeading(`${index + 1}. ${section.title}`, 15);
    if (section.text) layout.body(section.text);
    if (section.kind === 'receipt') {
      const own = signer?.sections?.[section.key];
      layout.receiptBlock(
        isReceipt(own) ? { ...own, signedOn: day(own.signedOn) } : null,
        filed && !own ? 'Not collected through the secure link. Collect the Individual\'s receipt on paper.'
          : late ? lateReceiptNote(late) : undefined,
      );
      return;
    }
    section.itemKeys.forEach((key, position) => {
      const item = snapshot.items.find((entry) => entry.key === key)!;
      const scopes = key === 'information' ? snapshot.healthScope.map((scope) => `- ${scope}`) : [];
      const last = position === section.itemKeys.length - 1;
      // An answer stays with its paragraph; the signatures stay with the last item.
      layout.ensureSpace(
        ITEM_HEADING + layout.bodyHeight(item.text)
        + scopes.reduce((sum, scope) => sum + layout.bodyHeight(scope) - 2, 0)
        + (item.label === section.title ? ANSWER_ROW : 0) + (last ? SIGNATURE_BLOCK : 0),
      );
      const options = key === 'media' ? MEDIA_OPTIONS : YES_NO;
      const recorded = choices ? `Recorded choice: ${CHOICE_LABELS[choices[key]] ?? choices[key]}` : undefined;
      // A section with one question of the same name needs no second heading,
      // so its answer goes under the paragraph instead of beside the heading.
      const beside = item.label !== section.title;
      if (beside) layout.itemHeadingWithAnswer(item.label, options, recorded);
      layout.body(item.text);
      for (const scope of scopes) layout.body(scope, 10.5, 1);
      if (beside) return;
      if (recorded) layout.body(recorded);
      else layout.choiceBoxes(options);
    });
    const own = signer ? itemSignature(snapshot, signer, section.itemKeys[0]) : null;
    layout.signatureBlock(own ? { ...own, signedOn: day(own.signedOn) } : null);
  });
  if (signer && (!signer.sections || late))
    layout.body('The signer confirmed these choices and agreed that the entered signature records their intent for each decision section above.');
}
