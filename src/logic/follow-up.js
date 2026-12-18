/**
 * A follow-up keeps one chain. A normal click starts a new one.
 *
 * Every follow-up sends the chain's screenshot once, on the first question,
 * then that first question and answer, then the turn right before the new
 * question. The first follow-up sends that opening turn only once. Middle
 * turns are not sent. Naming a monitor replaces the chain's screenshot.
 */

/** The JPEG already sent, kept in memory so a follow-up can attach it again. */
export function keepScreenshot(shot) {
  if (!shot?.data) return null;
  const image = {
    monitor: shot.monitor,
    mediaType: shot.mediaType || "image/jpeg",
    data: shot.data,
    width: shot.width,
    height: shot.height,
  };
  if (shot.jpeg) image.jpeg = shot.jpeg;
  if (shot.captureNote) image.captureNote = shot.captureNote;
  return image;
}

/**
 * The messages that come before the new question.
 * The image is on the first turn only. When the previous turn is the first
 * turn, it is included once.
 */
export function chainHistory(chain) {
  if (!chain?.first?.question || !chain?.first?.answer) return [];
  const image = keepScreenshot(chain.image);
  const turns = [{
    question: chain.first.question,
    answer: chain.first.answer,
    ...(image ? { image } : {}),
  }];
  const previous = chain.previous;
  const distinct = previous?.question && previous?.answer
    && (previous.question !== chain.first.question || previous.answer !== chain.first.answer);
  if (distinct) turns.push({ question: previous.question, answer: previous.answer });
  return turns;
}

/**
 * Remember the turn that just finished. A new chain keeps it as the anchor.
 * A follow-up keeps the anchor and replaces the previous turn, dropping
 * whatever was in the middle. A fresh capture replaces the screenshot.
 */
export function rememberChain(chain, turn, { replaceImage = true } = {}) {
  const saved = { question: turn.question, answer: turn.answer };
  const shot = keepScreenshot(turn.image);
  if (!chain?.first) {
    return { first: saved, previous: null, image: shot, depth: 1 };
  }
  return {
    first: chain.first,
    previous: saved,
    image: replaceImage && shot ? shot : keepScreenshot(chain.image),
    depth: (chain.depth || 1) + 1,
  };
}

export function sameMonitorTargets(numbered, monitors) {
  const wanted = new Set(monitors || []);
  return (numbered || []).filter((item) => wanted.has(item.number));
}

/** The reply button opens Fast/Hard and leaves the bubble's hide clock alone. */
export function followUpClickAction() {
  return {
    closeBubble: false,
    resetAutoHide: false,
    openModelPick: true,
  };
}
