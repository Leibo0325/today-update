const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');

const PATCH_PATH = path.join(__dirname, 'today-patch.json');
const PATCHED_FILES = new Set(['app.js', 'day-state.js', 'index.html', 'main.js', 'style.css']);
const FONT_PATH = 'fonts/FontQu-Smile.ttf';
const BLOCK_SIZE = 4 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function isFileDigest(description) {
  return description && Number.isSafeInteger(description.size) && description.size > 0 &&
    typeof description.sha256 === 'string' && SHA256.test(description.sha256);
}

function decodeOperations(file) {
  check(Array.isArray(file.operations) && file.operations.length, `No operations for ${file.path}.`);
  let size = 0;
  let lastCopyEnd = 0;
  const operations = file.operations.map(operation => {
    check(Array.isArray(operation) && operation.length === 3, `Invalid operation for ${file.path}.`);
    const [kind, value, parameter] = operation;
    if (kind === 'copy') {
      check(file.before && Number.isSafeInteger(value) && value >= lastCopyEnd &&
        Number.isSafeInteger(parameter) && parameter > 0 && parameter <= file.before.size - value,
        `Invalid source range for ${file.path}.`);
      lastCopyEnd = value + parameter;
      size += parameter;
      return { start: value, end: lastCopyEnd };
    }
    check(kind === 'insert' && typeof value === 'string' && value.length && BASE64.test(value),
      `Invalid insertion for ${file.path}.`);
    const bytes = Buffer.from(value, 'base64');
    check(bytes.toString('base64') === value && hash(bytes) === parameter,
      `Insertion checksum mismatch for ${file.path}.`);
    size += bytes.length;
    return { bytes };
  });
  check(size === file.after.size, `Unexpected output size for ${file.path}.`);
  if (!file.before) {
    const bytes = Buffer.concat(operations.map(operation => operation.bytes));
    check(hash(bytes) === file.after.sha256, `New file checksum mismatch for ${file.path}.`);
  }
  return operations;
}

function loadPatch() {
  const patch = JSON.parse(fs.readFileSync(PATCH_PATH, 'utf8'));
  check(patch.format === 1, 'Unsupported patch format.');
  check(isFileDigest(patch.original) && isFileDigest(patch.result), 'Invalid archive digest in patch.');
  check(isFileDigest(patch.font) && patch.font.path === FONT_PATH, 'Invalid font description in patch.');
  check(Array.isArray(patch.files) && patch.files.length === PATCHED_FILES.size, 'Invalid patch file list.');
  const remaining = new Set(PATCHED_FILES);
  const files = patch.files.map(file => {
    check(file && remaining.delete(file.path), 'Unexpected or duplicated file in patch.');
    check(file.path === 'day-state.js' ? file.before === null : isFileDigest(file.before),
      `Invalid original file description for ${file.path}.`);
    check(isFileDigest(file.after), `Invalid result file description for ${file.path}.`);
    return { ...file, operations: decodeOperations(file) };
  });
  return { ...patch, files };
}

function verifyBytes(bytes, description, label) {
  check(bytes.length === description.size && hash(bytes) === description.sha256,
    `${label} has the wrong size or SHA-256 checksum.`);
}

function readInput(filename, description, label) {
  const info = fs.statSync(filename);
  check(info.isFile() && info.size === description.size, `${label} has the wrong size.`);
  const bytes = fs.readFileSync(filename);
  verifyBytes(bytes, description, label);
  return bytes;
}

function readArchive(archive) {
  const headerLength = archive.readUInt32LE(4);
  const manifestLength = archive.readUInt32LE(12);
  const dataStart = 8 + headerLength;
  check(archive.readUInt32LE(0) === 4 && 16 + manifestLength <= dataStart && dataStart <= archive.length,
    'Invalid ASAR header.');
  const manifest = JSON.parse(archive.subarray(16, 16 + manifestLength).toString('utf8'));
  const entries = new Map();
  function readEntries(prefix, files) {
    for (const [name, entry] of Object.entries(files)) {
      check(name !== '.' && name !== '..' && !/[\\/]/.test(name), 'Invalid ASAR entry name.');
      const filename = prefix + name;
      if (entry.files) {
        readEntries(filename + '/', entry.files);
      } else {
        const offset = Number(entry.offset);
        check(typeof entry.offset === 'string' && Number.isSafeInteger(offset) && offset >= 0 &&
          Number.isSafeInteger(entry.size) && entry.size >= 0 && entry.size <= archive.length - dataStart - offset,
          `Invalid ASAR entry for ${filename}.`);
        entries.set(filename, archive.subarray(dataStart + offset, dataStart + offset + entry.size));
      }
    }
  }
  readEntries('', manifest.files);
  return entries;
}

function applyFiles(entries, patch) {
  for (const file of patch.files) {
    const original = entries.get(file.path);
    if (file.before) {
      check(original, `Missing original ASAR entry ${file.path}.`);
      verifyBytes(original, file.before, `Original ${file.path}`);
    } else {
      check(!entries.has(file.path), `Unexpected original ASAR entry ${file.path}.`);
    }
    const result = Buffer.concat(file.operations.map(operation =>
      operation.bytes || original.subarray(operation.start, operation.end)));
    verifyBytes(result, file.after, `Patched ${file.path}`);
    entries.set(file.path, result);
  }
}

function packArchive(entries) {
  const root = new Map();
  for (const [filename, bytes] of entries) {
    const pieces = filename.split('/');
    const name = pieces.pop();
    let folder = root;
    for (const piece of pieces) {
      if (!folder.has(piece)) folder.set(piece, new Map());
      folder = folder.get(piece);
    }
    folder.set(name, bytes);
  }

  const chunks = [];
  let offset = 0;
  function packEntries(folder) {
    const files = Object.create(null);
    const names = [...folder.keys()].sort((left, right) => {
      const a = left.toLowerCase();
      const b = right.toLowerCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
    for (const name of names) {
      const bytes = folder.get(name);
      if (bytes instanceof Map) {
        files[name] = { files: packEntries(bytes) };
        continue;
      }
      if (name.endsWith('.js')) new Script(bytes.toString('utf8'), { filename: name });
      const blocks = [];
      for (let index = 0; index < bytes.length; index += BLOCK_SIZE) {
        blocks.push(hash(bytes.subarray(index, index + BLOCK_SIZE)));
      }
      files[name] = {
        size: bytes.length,
        offset: String(offset),
        integrity: { algorithm: 'SHA256', hash: hash(bytes), blockSize: BLOCK_SIZE, blocks },
      };
      offset += bytes.length;
      chunks.push(bytes);
    }
    return files;
  }

  const json = Buffer.from(JSON.stringify({ files: packEntries(root) }), 'utf8');
  const packedLength = (4 + json.length + 3) & ~3;
  const header = Buffer.alloc(12 + packedLength);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(4 + packedLength, 4);
  header.writeUInt32LE(packedLength, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return Buffer.concat([header, ...chunks]);
}

function writeNewFile(filename, bytes) {
  const file = fs.openSync(filename, 'wx');
  let complete = false;
  try {
    fs.writeFileSync(file, bytes);
    fs.fsyncSync(file);
    complete = true;
  } finally {
    fs.closeSync(file);
    if (!complete) fs.unlinkSync(filename);
  }
}

function main(args) {
  if (args.length === 1 && args[0] === '--verify') {
    loadPatch();
    console.log('Patch payload checks passed.');
    return;
  }
  check(args.length === 3 && !args.some(argument => argument.startsWith('--')),
    'Usage: node apply-patch.cjs <original app.asar> <local font.ttf> <new app.asar> (or --verify)');
  const [original, font, output] = args;
  const patch = loadPatch();
  const entries = readArchive(readInput(original, patch.original, 'Official Windows Today 1.2.0 app.asar'));
  const fontBytes = readInput(font, patch.font, 'Local FontQu Smile TTF');
  check(!entries.has(FONT_PATH), 'The original archive unexpectedly contains the patch font.');
  applyFiles(entries, patch);
  entries.set(FONT_PATH, fontBytes);
  const archive = packArchive(entries);
  verifyBytes(archive, patch.result, 'Patched app.asar');
  writeNewFile(output, archive);
  console.log(`Created ${path.resolve(output)}`);
  console.log(`SHA-256 ${patch.result.sha256}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  const message = error.code === 'EEXIST' ? 'The output already exists. Choose a new output path.' : error.message;
  console.error(message);
  process.exitCode = 1;
}
