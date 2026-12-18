import test from "node:test";
import assert from "node:assert/strict";
import {
  sortDisplays,
  numberAtPoint,
  chooseStartPosition,
  filterSkippedMonitors,
  questionCaptureTargets,
  resolveTargets,
  matchSources,
  clampWindow,
  clampPosition,
  clampDropToSpider,
  SPIDER_BOX,
  commitSize,
  fitContentSize,
  placeContentWindow,
  anchorWindow,
  bubbleNudge,
  placeAtAnchor,
  fixedPagePlan,
  FLIP_PAGE,
  contentMove,
  spiderPoint,
  storyBubbleSize,
  STORY_BUBBLE,
  storyBubbleBox,
  rectForDrag,
  dragPosition,
  pageSizeLock,
  bottomRightOf,
} from "../src/logic/monitors.js";

function display(id, x, y, width = 1920, height = 1080) {
  return { id, bounds: { x, y, width, height } };
}

function desk() {
  return sortDisplays([
    display(20, 1920, 0),
    display(10, 0, 0),
    display(30, 3840, 0),
  ]);
}

test("monitors are numbered left to right", () => {
  const numbered = desk();
  assert.deepEqual(numbered.map((item) => item.number), [1, 2, 3]);
  assert.equal(numbered[0].display.id, 10);
  assert.equal(numberAtPoint(numbered, 2000, 10), 2);
  assert.equal(numberAtPoint(numbered, -5, 10), null);
});

test("no monitor in the sentence uses the cursor", () => {
  const numbered = desk();
  const targets = resolveTargets(
    { mode: "unspecified", monitors: [], ignored: [] },
    numbered,
    { x: 4000, y: 100 },
    1,
  );
  assert.deepEqual(targets.map((item) => item.number), [3]);
});

test("a question captures the named monitor, or the mouse when none is named", () => {
  const numbered = desk();
  const listed = resolveTargets(
    { mode: "listed", monitors: [1, 2], ignored: [] },
    numbered,
    { x: 4000, y: 100 },
    3,
  );
  assert.deepEqual(listed.map((item) => item.number), [1]);

  const all = resolveTargets(
    { mode: "all", monitors: [1, 2, 3], ignored: [] },
    numbered,
    { x: 4000, y: 100 },
    1,
  );
  assert.deepEqual(all.map((item) => item.number), [3]);

  const missing = resolveTargets(
    { mode: "unspecified", monitors: [], ignored: [9] },
    numbered,
    { x: -40, y: 10 },
    2,
  );
  assert.deepEqual(missing.map((item) => item.number), [2]);

  const gap = resolveTargets(
    { mode: "unspecified", monitors: [], ignored: [] },
    numbered,
    { x: -40, y: 4000 },
    3,
  );
  assert.deepEqual(gap.map((item) => item.number), [3]);
});

test("a saved drag position is kept when the window fits, and an off-screen one uses the primary", () => {
  const displays = desk().map((item) => item.display);
  displays[0].primary = true;
  const kept = chooseStartPosition({
    displays,
    settings: { characterMonitor: 1, windowPosition: { x: 2000, y: 400 } },
    windowSize: { width: 400, height: 600 },
  });
  assert.equal(kept.x, 2000);
  assert.equal(kept.y, 400);
  assert.equal(kept.reason, "saved");

  const fallback = chooseStartPosition({
    displays,
    settings: { characterMonitor: 2, windowPosition: { x: 9000, y: 9000 } },
    windowSize: { width: 400, height: 600 },
  });
  assert.equal(fallback.reason, "saved-offscreen");
  assert.deepEqual(
    { x: fallback.x, y: fallback.y },
    { x: bottomRightOf(displays[0], { width: 400, height: 600 }).x, y: bottomRightOf(displays[0], { width: 400, height: 600 }).y },
  );
});

/**
 * The user's real layout, in the same coordinate space Electron uses
 * (DIP). DISPLAY2 sits above the primary. DISPLAY3 is the tall screen
 * to the right. A 40px taskbar sits at the bottom of the primary.
 */
function userLayout() {
  return [
    {
      id: "DISPLAY1",
      primary: true,
      scaleFactor: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    },
    {
      id: "DISPLAY2",
      primary: false,
      scaleFactor: 1.5,
      bounds: { x: 0, y: -720, width: 1280, height: 720 },
      workArea: { x: 0, y: -720, width: 1280, height: 720 },
    },
    {
      id: "DISPLAY3",
      primary: false,
      scaleFactor: 1.25,
      bounds: { x: 1920, y: -1520, width: 1152, height: 2753 },
      workArea: { x: 1920, y: -1520, width: 1152, height: 2753 },
    },
  ];
}

function fullyInside(rect, displays) {
  return displays.some((display) => {
    const area = display.workArea || display.bounds;
    return rect.x >= area.x
      && rect.y >= area.y
      && rect.x + rect.width <= area.x + area.width
      && rect.y + rect.height <= area.y + area.height;
  });
}

test("the user's monitors: off-screen and hanging-off positions stay fully visible", () => {
  const displays = userLayout();
  const numbered = sortDisplays([...displays].reverse());
  assert.deepEqual(numbered.map((item) => item.display.id), ["DISPLAY1", "DISPLAY2", "DISPLAY3"]);
  assert.deepEqual(numbered.map((item) => item.number), [1, 2, 3]);

  const above = chooseStartPosition({
    displays,
    settings: { windowPosition: { x: 50, y: -1305 } },
    windowSize: { width: 280, height: 240 },
  });
  assert.equal(above.reason, "saved-offscreen");
  assert.equal(above.x, 1920 - 280 - 16);
  assert.equal(above.y, 1080 - 240 - 16);
  assert.equal(fullyInside(above, displays), true);

  const upper = chooseStartPosition({
    displays,
    settings: { windowPosition: { x: 40, y: -500 } },
    windowSize: { width: 280, height: 240 },
  });
  assert.equal(upper.reason, "saved");
  assert.equal(upper.x, 40);
  assert.equal(upper.y, -500);

  const missed = chooseStartPosition({
    displays,
    settings: { windowPosition: { x: 50, y: -1305 } },
    windowSize: { width: 200, height: 200 },
  });
  assert.equal(missed.reason, "saved-offscreen");
  assert.equal(missed.x, 1920 - 200 - 16);
  assert.equal(missed.y, 1080 - 200 - 16);
  assert.equal(fullyInside(missed, displays), true);

  const low = chooseStartPosition({
    displays,
    settings: { windowPosition: { x: 1600, y: 760 } },
    windowSize: { width: 400, height: 600 },
  });
  assert.equal(low.reason, "saved-offscreen");
  assert.equal(low.x, 1920 - 400 - 16);
  assert.equal(low.y, 1080 - 600 - 16);
  assert.equal(fullyInside(low, displays), true);

  const fitted = chooseStartPosition({
    displays,
    settings: { windowPosition: { x: 1600, y: 760 } },
    windowSize: { width: 280, height: 250 },
  });
  assert.equal(fitted.reason, "saved");
  assert.equal(fitted.x, 1600);
  assert.equal(fitted.y, 760);
  assert.equal(fullyInside(fitted, displays), true);

  const dragged = clampWindow({ x: -400, y: -2000, width: 280, height: 240 }, displays);
  assert.equal(dragged, null);
  const onTop = clampWindow({ x: 1000, y: -500, width: 280, height: 240 }, displays);
  assert.equal(fullyInside({ ...onTop, width: 280, height: 240 }, displays), true);
  assert.equal(onTop.x, 1000);
});

test("the story web grows the window in DIP pixels and stays on the work area", () => {
  // 1920x1080 at 100%. The work area is already DIP. scaleFactor is not applied again.
  const fullHd = { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1 };
  const natural = { width: 570, height: 780 };
  const fitted = fitContentSize(natural, fullHd);
  assert.equal(fitted.clamped, false);
  assert.equal(fitted.width, 570);
  assert.equal(fitted.height, 780);

  const parked = placeContentWindow({
    x: 1500,
    y: 700,
    currentWidth: 340,
    currentHeight: 480,
    fitted,
    workArea: fullHd,
  });
  assert.equal(parked.width, 570);
  assert.equal(parked.height, 780);
  assert.equal(parked.x + parked.width <= fullHd.x + fullHd.width, true);
  assert.equal(parked.y + parked.height <= fullHd.y + fullHd.height, true);
  assert.equal(parked.x >= fullHd.x, true);
  assert.equal(parked.y >= fullHd.y, true);

  // 1080p at 150% is about 1280x720 DIP, minus the taskbar. A 780px stack does not fit.
  const scaled = { x: 0, y: 0, width: 1280, height: 680, scaleFactor: 1.5 };
  const tight = fitContentSize(natural, scaled);
  assert.equal(tight.clamped, true);
  assert.equal(tight.width, 570);
  assert.ok(tight.height < natural.height);
  assert.ok(tight.height <= scaled.height - 32);
  const broughtIn = placeContentWindow({
    x: 900,
    y: 400,
    currentWidth: 340,
    currentHeight: 480,
    fitted: tight,
    workArea: scaled,
  });
  assert.equal(broughtIn.x >= 0, true);
  assert.equal(broughtIn.y >= 0, true);
  assert.equal(broughtIn.x + broughtIn.width <= scaled.width, true);
  assert.equal(broughtIn.y + broughtIn.height <= scaled.height, true);

  const roomy = storyBubbleBox({ windowWidth: 1600, windowHeight: 1200, chromeHeight: 240 });
  assert.equal(roomy.width, 550);
  assert.equal(roomy.minHeight, 490);
  assert.equal(roomy.maxHeight, 720);
  const squeezed = storyBubbleBox({
    windowWidth: tight.width,
    windowHeight: tight.height,
    chromeHeight: 240,
  });
  assert.ok(squeezed.width <= tight.width);
  assert.ok(squeezed.maxHeight + 240 <= tight.height);
  assert.equal(squeezed.minHeight <= squeezed.maxHeight, true);
  assert.equal(fitContentSize({ width: 10, height: 10 }, fullHd), null);
  assert.equal(fitContentSize({ width: 600, height: 800 }, null), null);
});

test("Flip's spider stays on one screen point through every bubble size", () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1.5 };
  const anchor = { x: 640, y: 860 };
  const states = [
    { name: "none", width: 280, height: 250, spiderX: 140, spiderY: 244 },
    { name: "listening", width: 336, height: 470, spiderX: 168, spiderY: 310 },
    { name: "thinking", width: 562, height: 651, spiderX: 281, spiderY: 640 },
    { name: "answer short", width: 562, height: 721, spiderX: 281, spiderY: 710 },
    { name: "answer long", width: 562, height: 875, spiderX: 281, spiderY: 864 },
    { name: "none again", width: 280, height: 250, spiderX: 140, spiderY: 244 },
  ];
  const placed = states.map((state) => {
    const nudgeX = bubbleNudge({ anchor, ...state, workArea });
    const bounds = anchorWindow({
      anchor,
      width: state.width,
      height: state.height,
      spiderX: state.spiderX + nudgeX,
      spiderY: state.spiderY,
    });
    return { ...state, nudgeX, ...bounds };
  });
  for (const bounds of placed) {
    assert.equal(bounds.spiderScreen.x, anchor.x, bounds.name);
    assert.equal(bounds.spiderScreen.y, anchor.y, bounds.name);
    assert.equal(bounds.nudgeX, 0, bounds.name);
  }
  assert.notEqual(placed[0].x, placed[3].x);
  assert.notEqual(placed[0].y, placed[4].y);
  assert.equal(placed[0].x, placed[5].x);
  assert.equal(placed[0].y, placed[5].y);

  // Against the right edge the wide bubble slides inside the page.
  // The spider's screen point does not change, and closing the bubble
  // puts the window back around the same point.
  const edge = { x: 1860, y: 900 };
  const edgeArea = { x: 0, y: 0, width: 1920, height: 1040 };
  const edgeStates = [states[0], states[2], states[4], states[0]];
  const edgePlaced = edgeStates.map((state) => {
    const nudgeX = bubbleNudge({ anchor: edge, ...state, workArea: edgeArea });
    const bounds = anchorWindow({
      anchor: edge,
      width: state.width,
      height: state.height,
      spiderX: state.spiderX + nudgeX,
      spiderY: state.spiderY,
    });
    return { nudgeX, ...bounds };
  });
  for (const bounds of edgePlaced) {
    assert.equal(bounds.spiderScreen.x, edge.x);
    assert.equal(bounds.spiderScreen.y, edge.y);
  }
  assert.ok(edgePlaced[2].nudgeX > 0);
  assert.ok(edgePlaced[2].x + edgePlaced[2].width <= edgeArea.width - 16);
  assert.equal(edgePlaced[0].spiderScreen.x, edgePlaced[3].spiderScreen.x);
  assert.equal(edgePlaced[0].spiderScreen.y, edgePlaced[3].spiderScreen.y);

  // A short 150% work area does not multiply the DIP size. The tall
  // bubble hangs past the top until it shrinks, and the spider stays.
  const shortScreen = { x: 0, y: 0, width: 1280, height: 680, scaleFactor: 1.5 };
  const tall = states[4];
  const hanging = anchorWindow({ anchor, ...tall, spiderX: tall.spiderX, spiderY: tall.spiderY });
  assert.equal(hanging.spiderScreen.y, anchor.y);
  assert.ok(hanging.y < shortScreen.y);
  const below = tall.height - tall.spiderY;
  const fitted = fitContentSize(tall, shortScreen);
  const shrunk = anchorWindow({
    anchor,
    width: fitted.width,
    height: fitted.height,
    spiderX: tall.spiderX,
    spiderY: fitted.height - below,
  });
  assert.equal(shrunk.spiderScreen.x, anchor.x);
  assert.equal(shrunk.spiderScreen.y, anchor.y);
  assert.equal(shrunk.height, fitted.height);
});

test("the spider stays put at 100, 125, and 150 percent, and every web is one size", () => {
  assert.deepEqual(storyBubbleSize(), STORY_BUBBLE);
  assert.equal(STORY_BUBBLE.width, 550);
  assert.equal(STORY_BUBBLE.height, 420);
  const anchor = { x: 900, y: 820 };
  const states = [
    { name: "idle", width: 272, height: 236 },
    { name: "listening", width: 324, height: 404 },
    { name: "thinking", width: 562, height: 651 },
    { name: "thinking fast", width: 562, height: 651 },
    { name: "thinking hard", width: 562, height: 651 },
    { name: "short answer", width: 562, height: 651 },
    { name: "long answer", width: 562, height: 651 },
    { name: "closed", width: 272, height: 236 },
  ];
  for (const scale of [1, 1.25, 1.5]) {
    const screens = [];
    for (const state of states) {
      const placed = placeAtAnchor({ anchor, ...state, scaleFactor: scale });
      screens.push(placed.spiderScreen);
      assert.deepEqual(placed.spiderScreen, { x: anchor.x, y: anchor.y }, `${state.name} @ ${scale}`);
      const point = spiderPoint(state.width, state.height, scale);
      assert.equal(point.spiderX, Math.round(state.width / 2));
      assert.equal(point.spiderY, state.height - 9);
    }
    assert.deepEqual(screens[0], screens[screens.length - 1]);
  }
  const at100 = placeAtAnchor({ anchor, width: 562, height: 651, scaleFactor: 1 });
  const at125 = placeAtAnchor({ anchor, width: 562, height: 651, scaleFactor: 1.25 });
  const at150 = placeAtAnchor({ anchor, width: 562, height: 651, scaleFactor: 1.5 });
  assert.deepEqual(at100, at125);
  assert.deepEqual(at125, at150);
  for (const name of ["thinking", "thinking fast", "thinking hard", "short answer", "long answer"]) {
    assert.deepEqual(storyBubbleSize(name), { width: 550, height: 420 }, name);
  }
});

test("listening and thinking share one window, so the spider does not move", () => {
  const anchor = { x: 2900, y: 1100 };
  const listening = fixedPagePlan({ anchor, reported: { width: 324, height: 405 } });
  const thinking = fixedPagePlan({ anchor, reported: { width: 562, height: 650 } });
  const hard = fixedPagePlan({ anchor, reported: { width: 562, height: 651 } });
  assert.equal(listening.action, "hold");
  assert.equal(listening.reason, "fixed-page");
  assert.deepEqual(listening.bounds, thinking.bounds);
  assert.deepEqual(thinking.bounds, hard.bounds);
  assert.deepEqual(listening.spider, anchor);
  assert.equal(listening.bounds.width, FLIP_PAGE.width);
  assert.equal(listening.bounds.height, FLIP_PAGE.height);
});

test("listening to thinking on monitor 3 keeps the spider and ignores a DPI echo", () => {
  const anchor = { x: 2900, y: 1100 };
  const listening = placeAtAnchor({ anchor, width: 324, height: 404 });
  const current = { x: listening.x, y: listening.y, width: 324, height: 404 };
  const thinking = contentMove({
    anchor,
    current,
    reported: { width: 562, height: 651 },
    scaleFactor: 1.25,
  });
  assert.equal(thinking.action, "move");
  assert.deepEqual(thinking.spider, anchor);
  const boundsAt = thinking.writes.findIndex((write) => write.op === "bounds");
  assert.equal(thinking.writes.filter((write) => write.op === "bounds").length, 1);
  assert.equal(
    thinking.writes.slice(0, boundsAt).some((write) => write.op === "minimum" && write.width === 562),
    false,
  );
  const hard = contentMove({
    anchor,
    current: thinking.bounds,
    reported: { width: 562, height: 651 },
    scaleFactor: 1.25,
  });
  assert.equal(hard.action, "ignore");
  assert.equal(hard.reason, "unchanged");
  const echo = contentMove({
    anchor,
    current: thinking.bounds,
    reported: { width: Math.round(562 * 1.25), height: Math.round(651 * 1.25) },
    scaleFactor: 1.25,
  });
  assert.equal(echo.action, "ignore");
  assert.equal(echo.reason, "dpi-echo");
});

test("a drag never changes the size", () => {
  const page = { width: 562, height: 705 };
  const lock = pageSizeLock(page);
  assert.equal(lock.resizable, false);
  assert.equal(lock.minWidth, 562);
  assert.equal(lock.maxWidth, 562);
  assert.equal(lock.minHeight, 705);
  assert.equal(lock.maxHeight, 705);
  const grab = { offsetX: 40, offsetY: 600 };
  const cursors = [
    { x: 1907, y: 590 },
    { x: 2100, y: 400 },
    { x: 400, y: 500 },
  ];
  const moves = cursors.map((cursor) => dragPosition({
    cursorX: cursor.x,
    cursorY: cursor.y,
    offsetX: grab.offsetX,
    offsetY: grab.offsetY,
  }));
  assert.deepEqual(moves.map((step) => step.method), ["setPosition", "setPosition", "setPosition"]);
  assert.deepEqual(moves.map((step) => step.x), [1867, 2060, 360]);
  assert.ok(moves.every((step) => step.width == null && step.height == null));
  assert.equal(lock.minWidth, page.width);
  assert.equal(lock.maxHeight, page.height);
});

test("window size stays fixed across the real mixed-DPI monitors", () => {
  const displays = userLayout();
  const logical = { width: 272, height: 229 };
  const spots = [
    { x: 400, y: 400 },
    { x: 80, y: -400 },
    { x: 2100, y: -200 },
  ];
  let observed = { ...logical };
  for (const [index, spot] of spots.entries()) {
    const fromScale = displays[index === 0 ? 0 : index - 1].scaleFactor;
    const toScale = displays[index].scaleFactor;
    const ratio = toScale / fromScale;
    observed = {
      width: Math.round(observed.width * ratio),
      height: Math.round(observed.height * ratio),
    };
    const committed = commitSize(logical, observed);
    assert.equal(committed.width, logical.width);
    assert.equal(committed.height, logical.height);
    const parked = clampPosition({ x: spot.x, y: spot.y, ...logical }, displays);
    assert.equal(parked.width, logical.width);
    assert.equal(parked.height, logical.height);
    const step = rectForDrag({ x: spot.x, y: spot.y, logicalSize: logical });
    assert.deepEqual({ width: step.width, height: step.height }, logical);
    observed = { width: committed.width, height: committed.height };
  }
});

test("background snapshots drop skipped monitors", () => {
  const numbered = desk();
  assert.deepEqual(filterSkippedMonitors(numbered, [2]).map((item) => item.number), [1, 3]);
  assert.deepEqual(filterSkippedMonitors(numbered, [1, 2, 3]).map((item) => item.number), []);
  assert.deepEqual(filterSkippedMonitors(numbered, []).map((item) => item.number), [1, 2, 3]);
});

test("the mouse on a skipped monitor uses the lowest monitor that is kept", () => {
  const numbered = desk();
  const onTwo = numbered.filter((item) => item.number === 2);
  const moved = questionCaptureTargets({
    reason: "mouse",
    targets: onTwo,
    numbered,
    skipMonitors: [2],
  });
  assert.equal(moved.redirected, true);
  assert.equal(moved.from, 2);
  assert.equal(moved.to, 1);
  assert.deepEqual(moved.targets.map((item) => item.number), [1]);

  const allSkipped = questionCaptureTargets({
    reason: "mouse",
    targets: onTwo,
    numbered,
    skipMonitors: [1, 2, 3],
  });
  assert.equal(allSkipped.redirected, false);
  assert.deepEqual(allSkipped.targets.map((item) => item.number), [2]);
});

test("a named monitor 2 is still captured, and a follow-up is left alone", () => {
  const numbered = desk();
  const named = questionCaptureTargets({
    reason: "named",
    targets: numbered.filter((item) => item.number === 2),
    numbered,
    skipMonitors: [2],
  });
  assert.equal(named.redirected, false);
  assert.deepEqual(named.targets.map((item) => item.number), [2]);

  const followUp = questionCaptureTargets({
    reason: "follow-up",
    targets: numbered.filter((item) => item.number === 2),
    numbered,
    skipMonitors: [2],
  });
  assert.equal(followUp.redirected, false);
  assert.deepEqual(followUp.targets.map((item) => item.number), [2]);
});

test("capture sources match display ids, with an order fallback", () => {
  const numbered = desk();
  const matched = matchSources(
    [
      { display_id: "30", name: "right" },
      { display_id: "10", name: "left" },
    ],
    numbered,
  );
  assert.equal(matched[0].source.name, "left");
  assert.equal(matched[1].source, null);
  assert.equal(matched[2].source.name, "right");

  const ordered = matchSources([{ name: "a" }, { name: "b" }, { name: "c" }], numbered);
  assert.deepEqual(ordered.map((item) => item.source.name), ["a", "b", "c"]);
});

function spiderOnSomeWorkArea(rect, displays) {
  const spider = {
    x: rect.x + SPIDER_BOX.left,
    y: rect.y + SPIDER_BOX.top,
    width: SPIDER_BOX.width,
    height: SPIDER_BOX.height,
  };
  return fullyInside(spider, displays);
}

test("the spider box matches the CSS: 260x218 sprite, centered, 8px above the page bottom", () => {
  assert.deepEqual(SPIDER_BOX, { left: 151, top: 479, width: 260, height: 218 });
  assert.equal(SPIDER_BOX.top + SPIDER_BOX.height, 697);
  assert.equal(SPIDER_BOX.left * 2 + SPIDER_BOX.width, 562);
});

test("a drop on monitor 2 stays where it was dropped, even when the transparent page hangs off", () => {
  const displays = userLayout();
  const size = { width: 562, height: 705 };
  // Downward drags from the top of monitor 2 (window top -712).
  for (const dy of [0, 25, 100, 200, 300, 450, 600]) {
    const drop = { x: 300, y: -712 + dy, ...size };
    if (!spiderOnSomeWorkArea(drop, displays)) continue;
    const parked = clampDropToSpider(drop, displays);
    assert.deepEqual({ x: parked.x, y: parked.y }, { x: drop.x, y: drop.y }, `down ${dy}`);
  }
  // The old whole-window clamp pulled a 100px downward drag back to y -705.
  const down = { x: 300, y: -612, ...size };
  assert.equal(clampPosition(down, displays).y, -705);
  assert.equal(clampDropToSpider(down, displays).y, -612);

  // Rightward drags across monitor 2, including past the old x 718 limit.
  for (const x of [0, 300, 718, 800, 869]) {
    const drop = { x, y: -712, ...size };
    if (!spiderOnSomeWorkArea(drop, displays)) continue;
    const parked = clampDropToSpider(drop, displays);
    assert.deepEqual({ x: parked.x, y: parked.y }, { x, y: -712 }, `right ${x}`);
  }
  assert.equal(clampPosition({ x: 800, y: -712, ...size }, displays).x, 718);
  assert.equal(clampDropToSpider({ x: 800, y: -712, ...size }, displays).x, 800);
});

test("a drop with the spider in the gap between monitors goes to the nearest monitor", () => {
  const displays = userLayout();
  const size = { width: 562, height: 705 };
  // Window at x 1300, y -712: spider spans x 1451..1711, y -233..-15.
  // Monitor 2 ends at x 1280, monitor 3 starts at x 1920, primary starts at y 0.
  const gap = { x: 1300, y: -712, ...size };
  assert.equal(spiderOnSomeWorkArea(gap, displays), false);
  const parked = clampDropToSpider(gap, displays);
  assert.equal(spiderOnSomeWorkArea(parked, displays), true);
  // Nearest work area is the primary just below (15px), so the spider drops to y 0.
  assert.equal(parked.y + SPIDER_BOX.top, 0);
  assert.equal(parked.x, 1300);

  // Spider pushed off the left edge of monitor 2 comes back onto monitor 2.
  const left = { x: -300, y: -712, ...size };
  const back = clampDropToSpider(left, displays);
  assert.equal(back.x + SPIDER_BOX.left, 0);
  assert.equal(back.y, -712);

  // Spider pushed above the top of monitor 3 comes back onto monitor 3.
  const above = { x: 2200, y: -2100, ...size };
  const down = clampDropToSpider(above, displays);
  assert.equal(down.y + SPIDER_BOX.top, -1520);
  assert.equal(down.x, 2200);
});
