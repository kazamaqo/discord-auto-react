import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/parser.js";

test("xar add emoji mention (old order)", () => {
  const r = parseCommand("xar add 🔥 <@123456789012345678>");
  assert.equal(r.action, "add");
  assert.deepEqual(r.emojis, ["🔥"]);
  assert.equal(r.userId, "123456789012345678");
  assert.equal(r.super, false);
  assert.equal(r.scope, "all");
});

test("xar add user many emojis super whole sv", () => {
  const r = parseCommand("xar add <@123456789012345678> 😇🥹😇💔🐵🫨😢😇🧅😭 super whole sv");
  assert.equal(r.action, "add");
  assert.deepEqual(r.emojis, ["😇", "🥹", "😇", "💔", "🐵", "🫨", "😢", "😇", "🧅", "😭"]);
  assert.equal(r.super, true);
  assert.equal(r.scope, "server");
});

test("xar add custom server emoji super", () => {
  const r = parseCommand("xar add <@123456789012345678> <:pepe:987654321098765432> super");
  assert.deepEqual(r.emojis, ["<:pepe:987654321098765432>"]);
  assert.equal(r.super, true);
});

test("xar remove user / emojis", () => {
  assert.equal(parseCommand("xar remove <@123456789012345678>").action, "remove");
  const r = parseCommand("xar remove <@123456789012345678> 🔥💔");
  assert.deepEqual(r.emojis, ["🔥", "💔"]);
});

test("xar list / clear / help", () => {
  assert.deepEqual(parseCommand("xar list"), { action: "list" });
  assert.deepEqual(parseCommand("xar clear"), { action: "clear" });
  assert.deepEqual(parseCommand("xar"), { action: "help" });
});

test("bad usage and non-commands", () => {
  assert.equal(parseCommand("xar add hello @user").action, "error");
  assert.equal(parseCommand("hello world"), null);
  assert.equal(parseCommand("xhelp"), null);
});
