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

test("for-in orders both children of each numeric subtree without changing the input", () => {
  const keys = ["x", "7", "002", "9", "4", "1", "0", "6", "2", "y", "8", "3", "5"];
  const original = keys.slice();
  expect(orderedObjectKeys(keys)).toEqual([
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "x", "002", "y",
  ]);
  expect(keys).toEqual(original);
});
