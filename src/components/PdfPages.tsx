/**
 * T788: a PDF's pages, drawn by the app inside its own dialog.
 *
 * The browser's PDF viewer in an <iframe> cannot be managed from our page: its
 * own Print button puts a print dialog over the app's tab, after which the X
 * and Escape do nothing until a reload, and it keeps every key pressed inside
 * it (T785). Drawn here, the document is ordinary page content: the dialog
 * always closes, and Print is ours (openPrintTab). It also shows every page on
 * phones, and in browsers with no PDF viewer.
 *
 * Only pages near the visible part hold a picture, so a long scan stays light.
 */
import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { defaultLoaders } from "../features/documents/extractText";
import "./pdfPages.css";

interface Viewport { width: number; height: number }
interface DrawTask { promise: Promise<void>; cancel(): void }
interface PdfPageProxy {
  getViewport(options: { scale: number }): Viewport;
  render(options: { canvas: HTMLCanvasElement; viewport: Viewport }): DrawTask;
  getTextContent(): Promise<{ items: { str?: string }[] }>;
}
interface PdfFile { numPages: number; getPage(number: number): Promise<PdfPageProxy> }

export const PDF_UNREADABLE_NOTE = "This PDF could not be shown here. Download it to read it.";

const ZOOMS = [1, 1.25, 1.5, 2, 3];
/** Phones refuse a canvas much over 16 million dots. */
const MAX_DOTS = 12_000_000;
const LETTER = 11 / 8.5;

/** Reader files served with the app (vite.config.ts): fonts, and decoders that need no WebAssembly, which the security policy blocks. */
function readerFiles() {
  const at = (folder: string) => new URL(`/pdfjs/${folder}/`, window.location.href).href;
  return { standardFontDataUrl: at("standard_fonts"), cMapUrl: at("cmaps"), cMapPacked: true, wasmUrl: at("wasm"), useWasm: false };
}

export default function PdfPages({ bytes, title }: { bytes: Uint8Array; title: string }) {
  const [file, setFile] = useState<PdfFile | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [width, setWidth] = useState(0);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    let close: (() => Promise<void>) | null = null;
    setFile(null);
    setFailed(false);
    void (async () => {
      const pdfjs = await defaultLoaders.loadPdfJs();
      if (!live) return;
      // A copy: pdf.js hands the bytes to its worker, which empties the original.
      const source = { data: bytes.slice(), isEvalSupported: false, ...readerFiles() };
      const task = pdfjs.getDocument(source);
      close = () => task.destroy();
      const opened = (await task.promise) as unknown as PdfFile;
      if (live) setFile(opened);
    })().catch(() => { if (live) setFailed(true); });
    return () => {
      live = false;
      void close?.().catch(() => undefined);
    };
  }, [bytes]);

  useEffect(() => {
    if (!scroller) return;
    // The room inside the padding; told once on opening, then on every change.
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    watch.observe(scroller);
    return () => watch.disconnect();
  }, [scroller]);

  if (failed) return <p className="pdf-pages-note" role="alert">{PDF_UNREADABLE_NOTE}</p>;
  return (
    <div className="pdf-pages">
      <div className="pdf-pages-bar">
        <span>{file ? `${file.numPages} ${file.numPages === 1 ? "page" : "pages"}` : "Opening pages…"}</span>
        <button type="button" className="icon-button" aria-label="Smaller" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>
          <Minus size={20} aria-hidden="true" />
        </button>
        <span aria-live="polite" className="pdf-pages-zoom">{Math.round(ZOOMS[zoom] * 100)}%</span>
        <button type="button" className="icon-button" aria-label="Larger" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="pdf-pages-scroll" ref={setScroller} role="region" aria-label={`Pages of ${title}`} tabIndex={0}>
        {file && scroller && width > 0 && Array.from({ length: file.numPages }, (_, index) => (
          <PdfPage key={index} file={file} number={index + 1} width={Math.round(width * ZOOMS[zoom])} scroller={scroller} />
        ))}
      </div>
    </div>
  );
}

function PdfPage({ file, number, width, scroller }: { file: PdfFile; number: number; width: number; scroller: HTMLElement }) {
  const sheet = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [shape, setShape] = useState(LETTER);
  /** Null until the page has been read. */
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // A busy browser can report several sightings at once, oldest first: the last is where the sheet is now.
    const watch = new IntersectionObserver((sightings) => setNear(sightings.at(-1)!.isIntersecting), { root: scroller, rootMargin: "100% 0px" });
    watch.observe(sheet.current!);
    return () => watch.disconnect();
  }, [scroller]);

  useEffect(() => {
    if (!near) {
      picture.current?.replaceChildren();
      return;
    }
    let live = true;
    let task: DrawTask | null = null;
    setFailed(false);
    void (async () => {
      const page = await file.getPage(number);
      if (!live) return;
      const size = page.getViewport({ scale: 1 });
      setShape(size.height / size.width);
      const sharp = (width * Math.min(window.devicePixelRatio || 1, 3)) / size.width;
      const viewport = page.getViewport({ scale: Math.min(sharp, Math.sqrt(MAX_DOTS / (size.width * size.height))) });
      // Drawn aside, then swapped in, so a page being made larger never blinks white.
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.setAttribute("aria-hidden", "true");
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!live) return;
      picture.current?.replaceChildren(canvas);
      const words = await page.getTextContent().then(({ items }) => items.map((item) => item.str ?? "").join(" ").trim(), () => null);
      if (live) setText(words);
    })().catch(() => { if (live) setFailed(true); });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [near, file, number, width]);

  return (
    <div className="pdf-page" ref={sheet} style={{ width, height: Math.round(width * shape) }}>
      <div ref={picture} />
      {failed && <p role="alert">Page {number} could not be drawn. Download the file to read it.</p>}
      <span className="sr-only">Page {number}. {text === "" ? "No text to read aloud on this page." : text}</span>
    </div>
  );
}
