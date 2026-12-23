import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand } from "../src/parser.js";

test("xar add emoji mention", () => {
  assert.deepEqual(parseCommand("xar add 🔥 <@123456789012345678>"), {
    action: "add",
    emoji: "🔥",
    userId: "123456789012345678",
    super: false,
  });
});

test("xar add emoji raw id", () => {
  assert.deepEqual(parseCommand("xar add ❤️ 123456789012345678"), {
    action: "add",
    emoji: "❤️",
    userId: "123456789012345678",
    super: false,
  });
});

test("xar add custom emoji", () => {
  assert.deepEqual(parseCommand("xar add <:pepe:123456789012345678> <@!987654321098765432>"), {
    action: "add",
    emoji: "<:pepe:123456789012345678>",
    userId: "987654321098765432",
    super: false,
  });
});

test("xar remove user / emoji user", () => {
  assert.deepEqual(parseCommand("xar remove <@123456789012345678>"), {
    action: "remove",
    userId: "123456789012345678",
    emoji: null,
    super: null,
  });
  assert.deepEqual(parseCommand("xar remove 🔥 <@123456789012345678>"), {
    action: "remove",
    userId: "123456789012345678",
    emoji: "🔥",
    super: false,
  });
});

test("xar add user emoji super (new order)", () => {
  assert.deepEqual(parseCommand("xar add <@123456789012345678> 💰 super"), {
    action: "add",
    emoji: "💰",
    userId: "123456789012345678",
    super: true,
  });
  assert.deepEqual(parseCommand("xar add <@123456789012345678> <:pepe:987654321098765432> super"), {
    action: "add",
    emoji: "<:pepe:987654321098765432>",
    userId: "123456789012345678",
    super: true,
  });
});

test("xar list / clear / help", () => {
  assert.deepEqual(parseCommand("xar list"), { action: "list" });
  assert.deepEqual(parseCommand("xar clear"), { action: "clear" });
  assert.deepEqual(parseCommand("xar"), { action: "help" });
});

test("bad usage and non-commands", () => {
  assert.equal(parseCommand("xar add hello @user").action, "error");
  assert.equal(parseCommand("xar add 🔥 notanid").action, "error");
  assert.equal(parseCommand("hello world"), null);
  assert.equal(parseCommand("xhelp"), null);
});
