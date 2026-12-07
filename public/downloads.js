const crcTable = Uint32Array.from({length:256}, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = byte & 1 ? 0xedb88320 ^ (byte >>> 1) : byte >>> 1;
  return byte;
});
const zipLimit = 0xffffffff;

function zipRecord(size, signature) {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0, signature, true);
  return view;
}

function safeFilename(name) {
  const clean = name.replace(/[\\/\u0000-\u001f:*?"<>|]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  return clean || 'Photo';
}

export async function photoZip(files) {
  if (files.length > 65535) throw new Error('Select fewer photos for one ZIP.');
  const entries = [];
  const directory = [];
  const usedNames = new Set();
  let offset = 0;
  let directorySize = 0;
  for (const {name, blob} of files) {
    const safe = safeFilename(name);
    const extensionIndex = safe.lastIndexOf('.');
    const stem = extensionIndex < 0 ? safe : safe.slice(0, extensionIndex);
    const extension = extensionIndex < 0 ? '' : safe.slice(extensionIndex);
    let unique = safe;
    for (let suffix = 2; usedNames.has(unique.toLowerCase()); suffix++) unique = `${stem} (${suffix})${extension}`;
    usedNames.add(unique.toLowerCase());
    const filename = new TextEncoder().encode(unique);
    if (filename.length > 65535) throw new Error('A filename is too long for the ZIP.');
    const nextOffset = offset + 30 + filename.length + blob.size;
    directorySize += 46 + filename.length;
    if (nextOffset + directorySize + 22 >= zipLimit) throw new Error('This ZIP is too large. Download a smaller selection.');

    let crc = 0xffffffff;
    for await (const chunk of blob.stream()) {
      for (const byte of chunk) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    }
    crc ^= 0xffffffff;
    const local = zipRecord(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x800, true); // UTF-8 filenames, stored originals.
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, filename.length, true);
    entries.push(local.buffer, filename, blob);

    const central = zipRecord(46, 0x02014b50);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
    central.setUint32(42, offset, true);
    directory.push(central.buffer, filename);
    offset = nextOffset;
  }
  const end = zipRecord(22, 0x06054b50);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end.buffer], {type:'application/zip'});
}

export async function downloadPhotos(photos, load) {
  if (!photos.length) return;
  const files = [];
  let bytes = 0;
  for (const photo of photos) {
    const name = photo.name || 'Photo';
    try {
      const response = await load(photo);
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.error || `Download failed (${response.status}).`);
      }
      const blob = await response.blob();
      bytes += blob.size;
      if (photos.length > 1 && bytes >= zipLimit) throw new Error('This ZIP is too large. Download a smaller selection.');
      files.push({name,blob});
    } catch (error) {
      throw new Error(`${name}: ${error.message}`);
    }
  }
  const blob = files.length === 1 ? files[0].blob : await photoZip(files);
  saveDownload(blob,files.length === 1 ? safeFilename(files[0].name) : 'TADA originals.zip');
}

export function saveDownload(blob,filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
