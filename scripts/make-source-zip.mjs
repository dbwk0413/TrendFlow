/*
 * 빌드가 끝난 뒤 전체 소스를 dist/downloads/trendflow-source.zip 으로 묶습니다.
 * (#lab 화면의 "전체 소스 다운로드" 버튼이 이 파일을 내려받습니다)
 *
 * - 외부 패키지 없이 Node 기본 기능(zlib)만 씁니다
 * - 넣는 것: 아래 INCLUDE 목록
 * - 빼는 것: .env 계열(예시 파일 제외) / node_modules / dist / .git / .vercel / supabase/.temp
 */
import { deflateRawSync } from "node:zlib";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "dist", "downloads");
const OUT_FILE = join(OUT_DIR, "trendflow-source.zip");
const PREFIX = "trendflow/";

const INCLUDE = [
  "index.html",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "vercel.json",
  "README.md",
  ".env.example",
  ".gitignore",
  "public",
  "scripts",
  "src",
  "supabase",
];

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".vercel", ".temp", ".branches", ".supabase"]);

function isSecretFile(name) {
  return /^\.env(\..+)?$/.test(name) && name !== ".env.example";
}

function walk(path, files) {
  let info;
  try {
    info = statSync(path);
  } catch {
    return;
  }

  const name = path.split(sep).pop();

  if (info.isDirectory()) {
    if (SKIP_DIRS.has(name)) return;
    for (const child of readdirSync(path).sort()) walk(join(path, child), files);
    return;
  }

  if (!info.isFile() || isSecretFile(name)) return;
  files.push(path);
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

const files = [];
for (const entry of INCLUDE) walk(join(ROOT, entry), files);

const locals = [];
const centrals = [];
let offset = 0;
const { time, day } = dosTime(new Date());

for (const file of files) {
  const name = Buffer.from(PREFIX + relative(ROOT, file).split(sep).join("/"), "utf8");
  const data = readFileSync(file);
  const compressed = deflateRawSync(data, { level: 9 });
  const crc = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8 파일 이름
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(day, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(day, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);

  locals.push(local, name, compressed);
  centrals.push(central, name);
  offset += local.length + name.length + compressed.length;
}

const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, Buffer.concat([...locals, ...centrals, end]));

console.log(`source zip: ${files.length}개 파일 → ${relative(ROOT, OUT_FILE)}`);
