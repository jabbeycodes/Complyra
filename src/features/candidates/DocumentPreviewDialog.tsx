import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Modal } from "../../components";
import { downloadBlob } from "../../data/openFile";

export interface LoadedDocument {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
}

/**
 * Preview of one candidate document in the house Modal (a ui-sdk Dialog).
 * The file comes through the caller's `load`, which uses the gated,
 * audit-logged download action, and lives in an object URL that is revoked
 * when the dialog closes (it is mounted only while open).
 */
export default function DocumentPreviewDialog({ title, load, onClose }: {
  title: string;
  load: () => Promise<LoadedDocument>;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<{ url: string; blob: Blob; contentType: string; fileName: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    load().then((document) => {
      if (!live) return;
      const blob = new Blob([document.bytes as BlobPart], { type: document.contentType });
      url = URL.createObjectURL(blob);
      setLoaded({ url, blob, contentType: document.contentType, fileName: document.fileName });
    }, (failure: unknown) => {
      if (live) setError(failure instanceof Error ? failure.message : "Could not open this document.");
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // The loader is fixed for the life of the dialog; it is reopened to load another file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal title={title} wide onClose={onClose}>
      <div className="candidate-preview">
        {error && <p role="alert">{error}</p>}
        {!loaded && !error && <p role="status">Opening document…</p>}
        {loaded && <>
          <p className="candidate-preview-name">{loaded.fileName}</p>
          {loaded.contentType.startsWith("image/")
            ? <img src={loaded.url} alt={title} />
            : <object data={loaded.url} type="application/pdf" aria-label={title}>
              <p>This browser cannot show the PDF here. Download it to read it.</p>
            </object>}
          <button type="button" className="candidate-action" onClick={() => downloadBlob(loaded.fileName, loaded.blob)}>
            <Download size={18} aria-hidden="true" /> Download
          </button>
        </>}
      </div>
    </Modal>
  );
}
