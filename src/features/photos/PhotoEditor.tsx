import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, RotateCw } from "lucide-react";
import { cropRect, PHOTO_MAX_SOURCE_BYTES, PHOTO_SIZE, uprightSize, type Framing } from "../../data/individualPhotos";
import "./photos.css";

const CENTERED: Framing = { zoom: 1, x: 0.5, y: 0.5 };

function drawPhoto(canvas: HTMLCanvasElement, source: ImageBitmap, turns: number, framing: Framing) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const upright = uprightSize(source.width, source.height, turns);
  const { sx, sy, size } = cropRect(upright.width, upright.height, framing);
  const scale = canvas.width / size;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, -sx * scale, -sy * scale);
  context.translate(upright.width / 2, upright.height / 2);
  context.rotate((turns * Math.PI) / 2);
  context.drawImage(source, -source.width / 2, -source.height / 2);
}

/**
 * Choose or take a picture, then frame it. `onChange` gets a square JPEG:
 * drawing it again here also turns phone photos upright and leaves the
 * location and camera details of the original behind.
 */
export default function PhotoEditor({
  onChange,
  disabled,
}: {
  onChange: (photo: Blob | null) => void;
  disabled?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const report = useRef(onChange);
  report.current = onChange;
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [turns, setTurns] = useState(0);
  const [framing, setFraming] = useState<Framing>(CENTERED);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!source || !canvas.current) return;
    let current = true;
    drawPhoto(canvas.current, source, turns, framing);
    canvas.current.toBlob((blob) => current && report.current(blob), "image/jpeg", 0.88);
    return () => {
      current = false;
    };
  }, [source, turns, framing]);

  async function choose(file: File | undefined) {
    if (!file) return;
    setError("");
    if (file.size > PHOTO_MAX_SOURCE_BYTES) {
      setError("Choose a picture smaller than 25 MB.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      report.current(null);
      setTurns(0);
      setFraming(CENTERED);
      setSource(bitmap);
    } catch {
      setError("This picture can't be opened here. Choose a JPG or PNG.");
    }
  }

  const picker = (label: string, icon: React.ReactNode, capture: boolean) => (
    <label className={`button photo-pick${capture ? " photo-pick-camera" : ""}`}>
      {icon} {label}
      <input
        type="file"
        accept="image/*"
        capture={capture ? "environment" : undefined}
        disabled={disabled}
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
    </label>
  );
  const slider = (label: string, key: keyof Framing, min: number, max: number) => (
    <label className="form-label">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step="0.01"
        value={framing[key]}
        disabled={disabled}
        onChange={(event) => setFraming({ ...framing, [key]: Number(event.target.value) })}
      />
    </label>
  );

  return (
    <div className="photo-editor">
      {source && (
        <div className="photo-frame">
          <canvas ref={canvas} width={PHOTO_SIZE} height={PHOTO_SIZE} role="img" aria-label="Photo preview" />
          <div className="photo-controls">
            {slider("Zoom", "zoom", 1, 4)}
            {slider("Move left or right", "x", 0, 1)}
            {slider("Move up or down", "y", 0, 1)}
            <button type="button" className="button" disabled={disabled} onClick={() => setTurns((turns + 1) % 4)}>
              <RotateCw size={16} aria-hidden="true" /> Rotate
            </button>
          </div>
        </div>
      )}
      <div className="photo-picks">
        {picker(source ? "Choose another photo" : "Choose a photo", <ImagePlus size={16} aria-hidden="true" />, false)}
        {picker("Take a photo", <Camera size={16} aria-hidden="true" />, true)}
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
