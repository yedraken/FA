"use client";
import { useRef, useState } from "react";
import { btn } from "../ui/buttons";
export function ZoomImage({
  src,
  title,
  cover = false,
}: {
  /** A function when the picture should only be made once it is opened */
  src: string | (() => string);
  title: string;
  cover?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, set] = useState(1);
  const [opened, open] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={"Enlarge " + title}
        className={
          cover
            ? "absolute inset-0 cursor-zoom-in"
            : "absolute bottom-2 right-2 rounded bg-black/80 px-3 py-2 text-xs font-semibold text-white"
        }
        onClick={() => {
          set(1);
          open(true);
          dialog.current?.showModal();
        }}
      >
        <span
          className={
            cover
              ? "absolute bottom-2 right-2 rounded bg-black/80 px-3 py-2 text-xs font-semibold text-white"
              : ""
          }
        >
          Zoom
        </span>
      </button>
      <dialog
        onKeyDown={(e) => e.stopPropagation()}
        ref={dialog}
        aria-label={title}
        className="fixed inset-0 m-auto h-[96dvh] w-[96vw] max-w-none overflow-hidden rounded-xl bg-app-surface p-0 text-app-text backdrop:bg-black/75"
      >
        <div className="flex h-full flex-col">
          <header className="flex flex-wrap items-center gap-2 p-2">
            <b className="w-full truncate text-sm md:w-auto md:flex-1">
              {title}
            </b>
            {[1, 2, 4].map((z) => (
              <button
                type="button"
                key={z}
                className={z === zoom ? btn.primary : btn.secondary}
                aria-pressed={z === zoom}
                onClick={() => set(z)}
              >
                {z === 1 ? "Fit" : z + "×"}
              </button>
            ))}
            <button
              type="button"
              className={btn.secondary + " ml-auto"}
              onClick={() => dialog.current?.close()}
            >
              Close
            </button>
          </header>
          <div
            key={zoom}
            className="min-h-0 flex-1 overflow-auto overscroll-contain bg-white"
          >
            {opened && <img
              loading="lazy"
              src={typeof src === "function" ? src() : src}
              alt={title}
              style={{
                width: zoom * 100 + "%",
                height: zoom * 100 + "%",
                maxWidth: "none",
                maxHeight: "none",
                objectFit: "contain",
              }}
            />}
          </div>
        </div>
      </dialog>
    </>
  );
}
