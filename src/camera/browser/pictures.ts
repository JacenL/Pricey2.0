import type { Event } from "../state";

/** The models see at most 448 pixels, and Safari ends pages that use too much memory. */
const LONGEST = 1600;

/** Turned the right way and made smaller. A canvas is used because every browser turns photos the right way there. */
export async function readPhoto(file: Blob): Promise<ImageBitmap> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("a picture without a size");
    const by = Math.min(1, LONGEST / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * by));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * by));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas here");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    try {
      return await createImageBitmap(canvas);
    } finally {
      empty(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function show(canvas: HTMLCanvasElement, picture: ImageBitmap) {
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d")?.drawImage(picture, 0, 0);
}

/** Safari keeps the memory of a canvas until it has no size. */
export function empty(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/** The back camera. The size is a wish: enough to recognise things, and light enough for ten looks a second. */
export async function openBackCamera(): Promise<MediaStream> {
  // Without https, and in some apps that show websites, there is no camera to ask for.
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("no camera here", "NotFoundError");
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 } } });
}

export const close = (stream: MediaStream | undefined) => stream?.getTracks().forEach((track) => track.stop());

export function whyNot(error: unknown): Extract<Event, { type: "camera" }>["is"] {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "refused";
  return name === "NotFoundError" || name === "OverconstrainedError" ? "missing" : "busy";
}
