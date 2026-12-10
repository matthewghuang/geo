import assert from "node:assert/strict";
import { encodeBundle, decodeBundle, isBundleBytes } from "../src/persistence/bundle";
import { buildScene } from "../src/domain/scenes";
import { POINT_KEYS, type Points } from "../src/domain/types";

const points = Object.fromEntries(POINT_KEYS.map((k) => [k, null])) as unknown as Points;
points.rear = { x: 100, y: 700 };
points.front = { x: 1100, y: 700 };
points.bb = { x: 500, y: 700 };
const scene = buildScene({
  points, wheelbaseMm: 1000, calibration: { source: "wheelbase", diagonalMm: null },
  photoName: "bike-side", rotationDeg: 0,
});
assert.equal(scene.version, 6, "fixture is a photo scene");

const image = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x10, 0x20, 0x30]).buffer;
const photo = { name: "bike-side.jpg", type: "image/jpeg", width: 3000, height: 2000, data: image };

// Round-trip: image bytes and scene survive exactly.
const encoded = encodeBundle({ tabName: "Road bike", scene, photo, exportedAt: 12345 });
assert.equal(isBundleBytes(encoded), true, "encoded bytes carry ESTA magic");
const decoded = decodeBundle(encoded);
assert.ok(decoded, "bundle decodes");
assert.equal(decoded.tabName, "Road bike");
assert.equal(decoded.exportedAt, 12345);
assert.deepEqual(decoded.photo && { ...decoded.photo, data: undefined },
  { name: "bike-side.jpg", type: "image/jpeg", width: 3000, height: 2000, data: undefined });
assert.deepEqual(new Uint8Array(decoded.photo!.data), new Uint8Array(image), "image bytes preserved exactly");
assert.equal(decoded.scene.version, 6);
assert.deepEqual(decoded.scene.points.bb, { x: 500, y: 700 });
assert.equal(decoded.scene.wheelbaseMm, 1000);

// Scene-only bundle (chart/no-photo): no image payload.
const noImage = encodeBundle({ tabName: "Chart bike", scene, photo: null });
const decodedNoImage = decodeBundle(noImage);
assert.ok(decodedNoImage);
assert.equal(decodedNoImage.photo, null, "scene-only bundle has no photo");
assert.equal(decodedNoImage.tabName, "Chart bike");

// Corrupt inputs decode to null, never throw.
const bytes = new Uint8Array(encoded);
assert.equal(decodeBundle(bytes.slice(0, bytes.length - 3)), null, "truncated bundle rejected");
assert.equal(decodeBundle(new Uint8Array([1, 2, 3, 4]).buffer), null, "foreign bytes rejected");
assert.equal(isBundleBytes(new Uint8Array([1, 2, 3, 4]).buffer), false);
const tampered = bytes.slice();
tampered[6] = 0xff; // corrupt manifest length
assert.equal(decodeBundle(tampered), null, "tampered length rejected");

// Encode rejects inconsistent input instead of writing an unreadable file.
assert.throws(() => encodeBundle({ tabName: "x", scene, photo: { ...photo, data: new ArrayBuffer(0) } }),
  /image bytes required/, "empty image with photo metadata rejected");

// A manifest whose scene fails validation is rejected on decode.
const badScene = { ...scene, tool: "other-tool" };
const badEncoded = encodeBundle({ tabName: "Bad", scene: badScene as typeof scene, photo, exportedAt: 1 });
assert.equal(decodeBundle(badEncoded), null, "invalid scene rejected");

console.log("PASS bundle: round-trip preserves image+scene; corrupt/invalid inputs rejected");
