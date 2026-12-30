import { inflateRawSync } from 'node:zlib';

/** All text and numbers of an .xlsx file. It is a zip of XML; a library for one check is not worth a dependency. */
export function xlsxText(file: Buffer): string {
  const parts: string[] = [];
  // The central directory: every entry has its sizes there, also when the file was written as a stream.
  for (let at = file.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = file.indexOf('PK\x01\x02', at + 4, 'latin1')) {
    const name = file.toString('utf8', at + 46, at + 46 + file.readUInt16LE(at + 28));
    if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) continue;
    const head = file.readUInt32LE(at + 42);
    const start = head + 30 + file.readUInt16LE(head + 26) + file.readUInt16LE(head + 28);
    const data = file.subarray(start, start + file.readUInt32LE(at + 20));
    parts.push((file.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)).toString('utf8'));
  }
  return parts.join(' ').replace(/<[^>]+>/g, ' ');
}
