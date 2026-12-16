import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const helpers = html.split("/* upload-helpers:start */")[1]
  .split("/* upload-helpers:end */")[0];
const api = new Function(helpers + `
  return { UPLOAD_LIMITS, formatBytes, isTextFile, isImageFile, isVideoFile,
           attachmentKind, previewText, combineAttachments, titleFromAttachments };`)();

test("one headline carries the team line, detail pill is gone", () => {
  assert.match(html, /<h1>One memory\. Every agent\. <em>One decision\.<\/em><\/h1>/);
  assert.doesNotMatch(html, /class="eyebrow"/);
  assert.doesNotMatch(html, /id="efficiency"|More efficient, measured/);
});

test("plus menu offers picture, file, and folder inputs", () => {
  assert.match(html, /id="plusBtn"/);
  assert.match(html, /Upload picture/);
  assert.match(html, /Upload file/);
  assert.match(html, /Upload folder/);
  assert.match(html, /accept="image\/\*"/);
  assert.match(html, /webkitdirectory/);
  assert.match(html, /not analyzed, not stored/);
  assert.match(html, /Never upload secrets/);
});

test("upload parsing helpers classify and limit honestly", () => {
  assert.equal(api.isTextFile("notes.md", ""), true);
  assert.equal(api.isTextFile("data.json", "application/json"), true);
  assert.equal(api.isTextFile("evil.exe", "application/octet-stream"), false);
  assert.equal(api.isImageFile("shot.png", "image/png"), true);
  assert.equal(api.isImageFile("notes.md", "text/markdown"), false);
  assert.equal(api.formatBytes(512), "512 B");
  assert.equal(api.formatBytes(2048), "2.0 KB");
  assert.equal(api.UPLOAD_LIMITS.textBytes, 256 * 1024);
  assert.equal(api.UPLOAD_LIMITS.folderFiles, 50);
});

test("preview, combine, and title come from real file text", () => {
  const list = [
    { kind: "text", name: "task.md", text: "# Fix mobile checkout\nRetry failed payments safely." },
    { kind: "image", name: "shot.png", text: undefined },
    { kind: "text", name: "notes.txt", text: "Second file body." },
  ];
  assert.equal(api.titleFromAttachments(list), "Fix mobile checkout");
  const combined = api.combineAttachments(list);
  assert.match(combined, /--- task\.md ---/);
  assert.match(combined, /Second file body/);
  assert.doesNotMatch(combined, /shot\.png/);
  assert.equal(api.previewText("a  b\n c", 10), "a b c");
  assert.match(api.previewText("x".repeat(50), 10), /…$/);
});

test("v32 brief upload: video kind, limits, honest preview labels", () => {
  assert.equal(api.isVideoFile("demo.mp4", "video/mp4"), true);
  assert.equal(api.isVideoFile("notes.md", "text/markdown"), false);
  assert.equal(api.attachmentKind("shot.png", "image/png"), "picture");
  assert.equal(api.attachmentKind("clip.webm", ""), "video");
  assert.equal(api.attachmentKind("data.csv", "text/csv"), "text");
  assert.equal(api.attachmentKind("evil.exe", "application/octet-stream"), "file");
  assert.equal(api.UPLOAD_LIMITS.maxAttachments, 12);
  assert.equal(api.UPLOAD_LIMITS.videoBytes, 25 * 1024 * 1024);
  assert.match(html, /id="briefPlusBtn"/);
  assert.match(html, /File \/ data/);
  assert.match(html, /preview only, never analyzed or stored/);
  assert.match(html, /Never attach secrets/);
});
