import { test } from "node:test";
import assert from "node:assert/strict";
import { coordinates, nearestPlace, tileId } from "../lib/placeNames";

test("Only valid numeric coordinate pairs are resolved", () => {
  assert.deepEqual(coordinates("23.710400, 90.407440"), [23.7104, 90.40744]);
  assert.deepEqual(coordinates(" -45.5,0 "), [-45.5, 0]);
  for (const value of [
    "Savar, Dhaka",
    "",
    "12 Main Street",
    "-90.1,0",
    "0,181",
  ])
    assert.equal(coordinates(value), null);
});
test("Nearby places are selected by distance, including at the date line", () => {
  assert.equal(
    nearestPlace(
      [23.71, 90.41],
      [
        [23.85, 90.25, "Savar"],
        [23.71, 90.407, "Dhaka"],
      ],
    ),
    "Dhaka",
  );
  assert.equal(nearestPlace([0, 0], [[10, 0, "Distant"]]), "");
  assert.equal(nearestPlace([0, 179.95], [[0, -179.99, "Across"]]), "Across");
  assert.equal(tileId(90, -180), tileId(90, 180));
});
