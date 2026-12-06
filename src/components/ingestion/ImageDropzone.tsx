"use client";

import { useEffect, useRef, useState } from "react";

export interface PastedImage {
  id: string;
  name: string;
  dataUrl: string;
  /** File's saved time (ms) — used to put screenshots back in capture order when names don't say */
  lastModified?: number;
  /** Order added (pastes/drops), the last fallback */
  addedAt?: number;
}

let addCounter = 0;

const MAX_SIDE = 2000;

/** Reads an image file, downscaling very large screenshots so requests stay small. */
export async function fileToImage(file: File): Promise<PastedImage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Unreadable image"));
    i.src = dataUrl;
  });
  let out = dataUrl;
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  if (scale < 1 || !/^data:image\/(png|jpeg|webp)/.test(dataUrl)) {
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL("image/png");
  }
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || "screenshot.png",
    dataUrl: out,
    ...(file.lastModified ? { lastModified: file.lastModified } : {}),
    addedAt: ++addCounter,
  };
}

export function ImageDropzone({
  images,
  onChange,
  active,
}: {
  images: PastedImage[];
  onChange: (imgs: PastedImage[]) => void;
  /** Listen for Ctrl+V globally while this tab is shown */
  active: boolean;
}) {
  const [drag, setDrag] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) {
      setErr("Only image files can go here — use the PDF tab for PDFs.");
      return;
    }
    setErr(null);
    const converted = await Promise.all(imgs.map(fileToImage));
    onChange([...imagesRef.current, ...converted]);
  };

  useEffect(() => {
    if (!active) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void addFiles(Array.from(e.dataTransfer.files));
        }}
        onClick={() => fileRef.current?.click()}
        className={`flex min-h-40 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${drag ? "border-app-accent bg-app-accent-soft" : "border-app-border bg-app-bg/50 hover:border-app-accent/60"}`}
      >
        <div className="text-sm font-semibold">Paste screenshots with Ctrl+V, drop images here, or click to choose</div>
        <div className="mt-1 text-xs text-app-muted">First Aid tables, micro charts, pathway diagrams — sent straight to the vision model.</div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      {err && <p className="mt-2 text-sm text-app-bad">{err}</p>}
      {images.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {images.map((img) => (
            <figure key={img.id} className="group relative overflow-hidden rounded-lg border border-app-border bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.dataUrl} alt={img.name} className="h-32 w-full object-contain" />
              <figcaption className="truncate border-t border-app-border px-2 py-1 text-xs text-app-muted">{img.name}</figcaption>
              <button
                onClick={() => onChange(images.filter((i) => i.id !== img.id))}
                className="absolute right-1 top-1 rounded bg-black/60 px-1.5 text-xs text-white opacity-0 group-hover:opacity-100"
                aria-label="Remove image"
              >
                ✕
              </button>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
