/**
 * Screenshot one or more monitors.
 *
 * Question captures and the background recorder share this. Question
 * captures ask for base64 because Claude needs it. Background snapshots
 * keep the JPEG bytes only, so we don't spend time encoding a second copy
 * every 3 seconds.
 *
 * Sizes: see src/logic/capture-size.js.
 */

import { desktopCapturer, nativeImage } from "electron";
import { matchSources } from "../logic/monitors.js";
import { fitBox, questionThumbnail } from "../logic/capture-size.js";
import { flipMaskRect, paintFlipMask } from "../logic/capture-mask.js";
import { log } from "./log.js";

function maskFlip(image, rect) {
  if (!rect) return image;
  const reported = image.getSize();
  const bitmap = image.toBitmap();
  const width = reported.width;
  const height = reported.height;
  if (bitmap.length !== width * height * 4) return image;
  const painted = paintFlipMask(bitmap, width, height, rect);
  return nativeImage.createFromBitmap(painted, { width, height });
}

export async function captureMonitors(
  numbered,
  { maxLongEdge, jpegQuality },
  { includeBase64 = false, suspendTopmost, restoreTopmost, flipWindow } = {},
) {
  if (!numbered.length) return [];
  const edge = Math.max(2, Math.round(maxLongEdge));
  const started = Date.now();
  const thumb = questionThumbnail(numbered.map((item) => item.display), edge);
  let hideMs = 0;
  let showMs = 0;
  let suspended = false;
  if (suspendTopmost) {
    const marked = Date.now();
    suspended = suspendTopmost() !== false;
    hideMs = Date.now() - marked;
  }
  let flip = null;
  if (includeBase64 && typeof flipWindow === "function") {
    try {
      flip = flipWindow() || null;
    } catch {
      flip = null;
    }
  }
  const sourcesStarted = Date.now();
  let sources;
  let sourcesMs = 0;
  try {
    sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: thumb,
      fetchWindowIcons: false,
    });
    sourcesMs = Date.now() - sourcesStarted;
  } finally {
    if (suspended && restoreTopmost) {
      const marked = Date.now();
      restoreTopmost();
      showMs = Date.now() - marked;
    }
  }
  const encodeStarted = Date.now();
  const matched = matchSources(sources, numbered);
  const images = [];

  for (const item of matched) {
    const thumbnail = item.source?.thumbnail;
    if (!thumbnail || thumbnail.isEmpty()) {
      images.push({ monitor: item.number, error: "empty" });
      continue;
    }

    const size = thumbnail.getSize();
    const fitted = fitBox(size.width, size.height, edge);
    let image = fitted.width === size.width && fitted.height === size.height
      ? thumbnail
      : thumbnail.resize({ width: fitted.width, height: fitted.height, quality: "good" });
    if (flip?.bounds && item.display) {
      const picture = image.getSize();
      const rect = flipMaskRect({
        window: flip.bounds,
        display: item.display,
        scaleFactor: item.display.scaleFactor,
        imageWidth: picture.width,
        imageHeight: picture.height,
      });
      image = maskFlip(image, rect);
    }

    let quality = jpegQuality;
    let jpeg = image.toJPEG(quality);
    // Stay under a size Claude accepts comfortably.
    while (jpeg.length > 1_500_000 && quality > 40) {
      quality -= 10;
      jpeg = image.toJPEG(quality);
    }

    images.push({
      monitor: item.number,
      mediaType: "image/jpeg",
      jpeg,
      data: includeBase64 ? jpeg.toString("base64") : "",
      width: fitted.width,
      height: fitted.height,
    });
  }
  const encodeMs = Date.now() - encodeStarted;
  const elapsedMs = Date.now() - started;
  images.elapsedMs = elapsedMs;
  if (includeBase64) {
    log(
      "info",
      `Capture: hide ${hideMs} ms, sources ${sourcesMs} ms, encode ${encodeMs} ms, show ${showMs} ms, total ${elapsedMs} ms.`,
    );
  }

  return images;
}
