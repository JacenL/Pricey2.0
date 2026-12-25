export type Camera = {
  size: string;
  /** Waits for a picture that has not been used yet, so the same picture never counts twice. */
  nextPicture(): Promise<ImageBitmap>;
  /** The picture on screen right now, as a tap would use. */
  currentPicture(): Promise<ImageBitmap>;
  /** How many different pictures the camera has delivered so far. */
  delivered(): number;
  stop(): void;
};

const PATIENCE = 5000;

/** Follows a playing video and counts the pictures the camera really delivers. */
export function followCamera(video: HTMLVideoElement): Camera {
  if (!("requestVideoFrameCallback" in video)) throw new Error("this browser cannot count camera pictures");
  let delivered = 0;
  let used = 0;
  let wake: (() => void) | undefined;
  let watching = video.requestVideoFrameCallback(function seen() {
    delivered += 1;
    wake?.();
    watching = video.requestVideoFrameCallback(seen);
  });
  return {
    size: `${video.videoWidth} x ${video.videoHeight}`,
    async nextPicture() {
      if (delivered === used) {
        await new Promise<void>((resolve, reject) => {
          const late = setTimeout(() => reject(new Error("the camera stopped sending pictures")), PATIENCE);
          wake = () => {
            clearTimeout(late);
            resolve();
          };
        });
        wake = undefined;
      }
      used = delivered;
      return createImageBitmap(video);
    },
    currentPicture: () => createImageBitmap(video),
    delivered: () => delivered,
    stop: () => video.cancelVideoFrameCallback(watching),
  };
}
