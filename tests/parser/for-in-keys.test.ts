import { expect, test } from "bun:test";
import { orderedObjectKeys } from "../../node_modules/parser/for-in-keys";

test("for-in numeric object keys sort before string keys", () => {
  expect(orderedObjectKeys(["name", "10", "2", "0", "label"])).toEqual([
    "0", "2", "10", "name", "label",
  ]);
});

test("for-in preserves insertion order for non-index string keys", () => {
  expect(orderedObjectKeys(["second", "01", "first", "4294967295", "last"])).toEqual([
    "second", "01", "first", "4294967295", "last",
  ]);
});

test("for-in recognizes the largest valid integer index", () => {
  expect(orderedObjectKeys(["4294967294", "3", "4294967295", "1"])).toEqual([
    "1", "3", "4294967294", "4294967295",
  ]);
});

test("for-in keeps zero as an integer index but not a leading-zero key", () => {
  expect(orderedObjectKeys(["00", "0", "01", "1"])).toEqual([
    "0", "1", "00", "01",
  ]);
});
