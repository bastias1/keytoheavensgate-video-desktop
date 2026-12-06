import { convertFileSrc } from "@tauri-apps/api/core";

/** A JPEG of the frame at about 1 s (or the middle of shorter Videos). Adapted from the site's upload box. */
export function makeThumbnail(path: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    let settled = false;

    // Release the media pipeline before resolving or rejecting, so Windows isn't still holding a temp .mp4 open.
    const release = () => {
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      release();
      reject(new Error("Couldn't read the Video to make a thumbnail."));
    };
    const capture = () => {
      if (settled) return;
      if (video.videoWidth === 0 || video.videoHeight === 0) return fail();
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) return fail();
      context.drawImage(video, 0, 0);
      release();
      canvas.toBlob(
        (jpeg) => {
          if (settled) return;
          settled = true;
          if (jpeg) resolve(jpeg);
          else reject(new Error("Couldn't read the Video to make a thumbnail."));
        },
        "image/jpeg",
        0.85,
      );
    };

    // The asset protocol is another origin; without CORS the canvas would be tainted and toBlob would throw.
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadedmetadata = () => {
      const target = Number.isFinite(video.duration) ? Math.min(1, video.duration / 2) : 0;
      if (target > 0) {
        video.onseeked = capture;
        video.currentTime = target;
      } else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        capture();
      } else {
        video.onloadeddata = capture;
      }
    };
    video.onerror = fail;
    video.src = convertFileSrc(path);
  });
}
