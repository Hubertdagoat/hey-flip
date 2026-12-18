import test from "node:test";
import assert from "node:assert/strict";
import { HARD_SEARCH_RULES, needsWebSearch } from "../src/logic/web-search.js";

test("questions that need outside information turn search on", () => {
  const samples = [
    "is this tweet real",
    "are people saying it's true",
    "is this real or fake",
    "fact check this headline",
    "did this actually happen",
    "what are people saying about this",
    "what's the weather today",
    "who won last night",
    "what is the price of this stock",
    "look this up",
    "any updates on this story",
  ];
  for (const sample of samples) {
    const result = needsWebSearch(sample);
    assert.equal(result.needsSearch, true, sample);
    assert.ok(result.rule, sample);
  }
});

test("the three logged questions need search, and a follow-up keeps it", () => {
  const samsung = "Can you go on Twitter and tell me if anyone is saying anything about Samsung stock nuking today?";
  const tweet = "Hey Flip, do you see this tweet about this woman in a police incident? Can you give me more information on when this happened? Give me on a scale from 1 to 10. How viral is this?";
  const alive = "Can you tell me, is the woman in this situation, is she okay? Is she still alive? Is she in a hospital?...";
  assert.equal(needsWebSearch(samsung).needsSearch, true, samsung);
  assert.equal(needsWebSearch(tweet).needsSearch, true, tweet);
  assert.equal(needsWebSearch(alive).needsSearch, true, alive);
  assert.equal(
    needsWebSearch("what color is the button", { prior: [{ question: samsung }] }).needsSearch,
    true,
  );
  assert.equal(
    needsWebSearch("what color is the button", { prior: [{ question: "what does this error say" }] }).needsSearch,
    false,
  );
});

test("a price comparison with other retailers needs search", () => {
  const codamex = "Do you see this top item on monitor three, the Codamex Christmas Kitchen? Can you compare price data with other online retailers and tell me if $7 is a good price for this item?";
  assert.equal(needsWebSearch(codamex).needsSearch, true, codamex);
  const others = [
    "compare this with other stores",
    "is $7 a good price",
    "is this a good deal",
    "is it worth it",
    "anything cheaper",
    "which is the cheapest",
    "how is this priced",
    "check the prices",
    "look at other online retailers",
    "is it on Amazon",
    "what about Walmart",
    "check eBay",
    "any reviews",
    "what's the rating",
    "what's the live score",
    "current weather in El Paso",
    "the latest news",
    "what is happening right now",
    "look up this item",
    "google this",
    "find out if this is sold out",
    "what is the stock at",
    "On Monitor 1, can you tell me what TV show this is called and what episode this is of the show?",
    "what movie is this",
    "who is this person",
    "identify this product",
    "can you tell me a little bit about this Dave Portnoy situation",
    "what happened here",
    "the drama around this",
  ];
  for (const sample of others) {
    assert.equal(needsWebSearch(sample).needsSearch, true, sample);
  }
  const show = needsWebSearch("what tv show is this and what episode");
  assert.equal(show.rule, "identify");
  assert.equal(HARD_SEARCH_RULES.has(show.rule), true);
});

test("death, did, and arrest questions go straight to hard", () => {
  const samples = [
    "is punch the monkey dead",
    "is he dead",
    "is she dead",
    "are they dead",
    "when did punch the monkey die",
    "when did he die",
    "did punch the monkey die",
    "did he get arrested",
    "did she go to prison",
    "was he charged",
    "is he in prison",
    "he was arrested",
    "he was sentenced",
    "she was convicted",
  ];
  for (const sample of samples) {
    const result = needsWebSearch(sample);
    assert.equal(result.needsSearch, true, sample);
    assert.equal(result.rule, "person", sample);
    assert.equal(HARD_SEARCH_RULES.has(result.rule), true, sample);
  }
});

test("ordinary did and dead-device questions stay off Hard", () => {
  const samples = [
    "did it work",
    "did you see that",
    "did the update install",
    "did I close the window",
    "when did this file change",
    "is the battery dead",
    "is this link dead",
    "is the pixel dead",
    "is that a dead pixel",
    "the battery is dead",
  ];
  for (const sample of samples) {
    const result = needsWebSearch(sample);
    assert.equal(result.needsSearch, false, sample);
    assert.notEqual(result.rule, "person", sample);
    assert.equal(HARD_SEARCH_RULES.has(result.rule), false, sample);
  }
});

test("questions the screenshot can answer stay local", () => {
  const samples = [
    "what does this error say",
    "summarize this window",
    "what color is the button",
    "how do I fix this code",
    "read the text on screen",
    "what is on monitor 2",
    "I didn't realize that button was there",
    "explain this diagram",
    "Do you see this top item on monitor three, the Codamex Christmas Kitchen?",
    "what does the label say",
    "read the title of this window",
    "how many rows are in this table",
  ];
  for (const sample of samples) {
    assert.equal(needsWebSearch(sample).needsSearch, false, sample);
  }
});
