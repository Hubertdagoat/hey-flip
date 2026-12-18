import test from "node:test";
import assert from "node:assert/strict";
import { CLOUD_LOBE, CLOUD_TAIL, cloudPath } from "../src/logic/cloud-shape.js";

function arcRadii(path) {
  return [...path.matchAll(/A ([\d.]+) \1/g)].map((match) => Number(match[1]));
}

test("cloud lobes stay round and the same size when the bubble grows taller", () => {
  const short = arcRadii(cloudPath(320, 180));
  const tall = arcRadii(cloudPath(320, 420));
  assert.ok(short.length > 6);
  assert.ok(short.every((radius) => radius === CLOUD_LOBE || radius === CLOUD_TAIL));
  assert.ok(tall.every((radius) => radius === CLOUD_LOBE || radius === CLOUD_TAIL));
  assert.ok(tall.filter((radius) => radius === CLOUD_LOBE).length > short.filter((radius) => radius === CLOUD_LOBE).length);
  assert.equal(short.filter((radius) => radius === CLOUD_TAIL).length, 1);
  assert.equal(tall.filter((radius) => radius === CLOUD_TAIL).length, 1);
  assert.doesNotMatch(cloudPath(320, 180), /Q /);
});
