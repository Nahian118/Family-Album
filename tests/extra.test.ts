import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { processPhoto } from "../lib/image";
import { maxSize } from "../lib/types";
import { list } from "../lib/archive";
const fixture = () =>
  sharp({
    create: {
      width: 1024,
      height: 768,
      channels: 4,
      background: { r: 38, g: 144, b: 255, alpha: 0.5 },
    },
  });
for (const format of ["png", "webp"] as const)
  test(format + " to JPEG and thumbnail", async () => {
    const result = await processPhoto(
      await fixture()[format]().toBuffer(),
      "image/" + format,
    );
    const full = await sharp(result.full).metadata(),
      small = await sharp(result.thumb).metadata();
    assert.deepEqual(
      [
        full.format,
        full.width,
        full.height,
        full.hasAlpha,
        small.format,
        small.width,
        small.height,
      ],
      ["jpeg", 1024, 768, false, "webp", 720, 540],
    );
    assert.equal(result.taken_at, null);
  });
test("EXIF orientation corrected without retaining an orientation tag", async () => {
  const original = await fixture()
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const result = await processPhoto(original, "image/jpeg");
  const full = await sharp(result.full).metadata(),
    small = await sharp(result.thumb).metadata();
  assert.deepEqual(
    [full.width, full.height, full.orientation, small.width, small.height],
    [768, 1024, undefined, 720, 960],
  );
});
test("empty files and photos over configured limit", async () => {
  for (const file of [Buffer.alloc(0), Buffer.alloc(maxSize + 1)])
    await assert.rejects(processPhoto(file, "image/png"), /Invalid file/);
});
test("metadata export pagination with 1201 records", async () => {
  const expected = Array.from({ length: 1201 }, (_, i) => i);
  const actual = await list({
    range: (start: number, end: number) => ({
      data: expected.slice(start, end + 1),
    }),
  });
  assert.deepEqual(actual, expected);
});
