/**
 * Looks at a file without a virus scanner. It finds file types and tricks that are used to do harm. It can't find a virus,
 * so passing it never means a file is safe, and nothing here may be shown as if it did.
 *
 * danger: blocked always. opaque: can't be looked into, so it is blocked unless a virus scanner has passed it.
 */
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { isBlockedFile } from './clamav.ts';

export interface Finding { level: 'danger' | 'opaque'; reason: string }
const danger = (reason: string): Finding => ({ level: 'danger', reason });
const opaque = (reason: string): Finding => ({ level: 'opaque', reason });

const PROGRAM = new Set(`app application gadget msc msh msh1 msh2 mshxml msh1xml msh2xml ps1xml ps2 ps2xml psc1 psc2 psd1 psm1 sh bash zsh csh ksh fish command run bin elf out deb rpm pkg mpkg dmg
appimage snap flatpak appx appxbundle msix msixbundle appinstaller xpi crx ipa aab dex class com ocx sys drv ax ws wsc sct shb shs scf url website webloc desktop inf ins isp job jnlp chm hlp
rdp ica settingcontent-ms library-ms search-ms searchconnector-ms appref-ms diagcab cab theme themepack py pyc pyw pyz pl rb php lua action workflow scpt applescript vhd vhdx vmdk udf xll wll`.split(/\s+/));
const MACROS = new Set('docm dotm xlsm xltm xlsb xlam xla pptm potm ppam ppsm sldm ppa ade adp mde mdb mda accdb accde accda accdr iqy slk one onepkg'.split(' '));
/** Pages run code when they are opened from a disk. */
const PAGES = new Set('htm html xhtml shtml xht hta mht mhtml svg svgz xml xsl xslt'.split(' '));
const ARCHIVES = new Set('zip rar 7z tar gz tgz bz2 tbz tbz2 xz txz lz lzma zst z ace arj lha lzh cpio uue'.split(' '));

const extension = (name: string) => name.trim().replace(/[. ]+$/, '').toLowerCase().match(/\.([a-z0-9_-]{1,24})$/)?.[1] ?? '';

/** Judged by name alone, before anything has been fetched. */
export function judgeName(name: string): Finding | null {
  const ext = extension(name);
  if (isBlockedFile(name) || PROGRAM.has(ext)) return danger('It is a program, script or shortcut.');
  if (MACROS.has(ext)) return danger('This kind of document can run code.');
  if (PAGES.has(ext)) return danger('Web pages and SVG drawings can run code when they are opened.');
  if (['eml', 'msg'].includes(ext)) return opaque('It is an email that may hold files of its own.');
  if (ARCHIVES.has(ext) && ext !== 'zip') return opaque('Tomex can’t look inside this kind of archive.');
  return null;
}

const starts = (d: Buffer, hex: string, at = 0) => d.subarray(at, at + hex.length / 2).toString('hex') === hex;
const PROGRAMS = ['4d5a', '7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', '4c0000000114020000000000c000000000000046', '2321', '6465780a'];
const PACKED = ['526172211a07', '377abcaf271c', '1f8b', '425a68', 'fd377a585a00', '4d534346', '28b52ffd', '1f9d', '60ea'];
const inUtf16 = (d: Buffer, text: string) => d.includes(Buffer.from(text, 'utf16le'));

/** What the first bytes should be when a file has one of these names. */
const EXPECTED: Record<string, (d: Buffer) => boolean> = {
  pdf: (d) => d.subarray(0, 1024).includes('%PDF-'), png: picture, jpg: picture, jpeg: picture, gif: picture, webp: picture,
  zip: (d) => starts(d, '504b'), docx: office, xlsx: office, pptx: office, odt: (d) => starts(d, '504b0304'), ods: (d) => starts(d, '504b0304'), odp: (d) => starts(d, '504b0304'),
};
function office(d: Buffer) { return starts(d, '504b0304') || starts(d, 'd0cf11e0'); }
function picture(d: Buffer) { return imageType(d) !== null; }

export function imageType(d: Buffer): string | null {
  if (starts(d, '89504e470d0a1a0a')) return 'image/png';
  if (starts(d, 'ffd8ff')) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(d.subarray(0, 6).toString('latin1'))) return 'image/gif';
  return d.subarray(0, 4).toString('latin1') === 'RIFF' && d.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null;
}

interface Entry { name: string; encrypted: boolean; method: number; packed: number; size: number; at: number }
/** The list at the end of a zip, which is what programs that open it go by. Null when it can't be read. */
function zipEntries(d: Buffer): Entry[] | null {
  const end = d.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (end < 0 || end + 22 > d.length) return null;
  const count = d.readUInt16LE(end + 10);
  let at = d.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) return null;
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > d.length || !starts(d, '504b0102', at)) return null;
    const nameLength = d.readUInt16LE(at + 28), flags = d.readUInt16LE(at + 8);
    out.push({ name: d.subarray(at + 46, at + 46 + nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1'), encrypted: Boolean(flags & 1), method: d.readUInt16LE(at + 10), packed: d.readUInt32LE(at + 20), size: d.readUInt32LE(at + 24), at: d.readUInt32LE(at + 42) });
    at += 46 + nameLength + d.readUInt16LE(at + 30) + d.readUInt16LE(at + 32);
  }
  return out;
}
const HEAD = 8192, UNPACK_LIMIT = 20_000_000;
/** The bytes of one entry. Null when they can't be had within the limit. */
function unzip(d: Buffer, e: Entry): Buffer | null {
  if (e.size > UNPACK_LIMIT || e.at + 30 > d.length || !starts(d, '504b0304', e.at)) return null;
  const from = e.at + 30 + d.readUInt16LE(e.at + 26) + d.readUInt16LE(e.at + 28), packed = d.subarray(from, from + e.packed);
  try { return e.method === 0 ? packed : e.method === 8 ? inflateRawSync(packed, { maxOutputLength: UNPACK_LIMIT }) : null; } catch { return null; }
}

function judgeZip(d: Buffer, depth: number): Finding | null {
  const entries = zipEntries(d);
  if (!entries) return opaque('The archive is damaged or can’t be read.');
  if (entries.some((e) => e.encrypted)) return danger('It is locked with a password, which hides what is inside.');
  const names = entries.map((e) => e.name.toLowerCase());
  if (names.some((n) => /(^|\/)vba(project|data)/.test(n) || n.includes('/activex/') || n.includes('macrosheets/'))) return danger('It contains macros, which can run code.');
  // Office documents hold parts named .xml and .bin that are nothing by themselves.
  if (names.includes('[content_types].xml')) return names.some((n) => /\/embeddings\/oleobject/.test(n)) ? opaque('It has another file embedded in it.') : null;
  if (names.includes('mimetype')) return names.some((n) => /^(basic|scripts)\/./.test(n)) ? danger('It contains macros, which can run code.') : null;
  if (names.includes('androidmanifest.xml') || names.includes('meta-inf/manifest.mf')) return danger('It is a program.');
  let budget = 2 * UNPACK_LIMIT, unread: Finding | null = null;
  for (const e of entries) {
    if (e.name.endsWith('/')) continue;
    const found = judgeName(e.name);
    if (found?.level === 'danger') return danger(`It holds “${e.name.split('/').at(-1)!.slice(0, 80)}”. ${found.reason}`);
    if (found) { unread ??= opaque('It is an archive with another archive or email inside.'); continue; }
    budget -= e.size;
    const inside = budget < 0 ? null : unzip(d, e);
    if (!inside) { unread ??= opaque('It is too large to look through.'); continue; }
    const deeper = depth ? judgeBytes(inside, e.name, depth - 1) : opaque('It has too many archives inside one another.');
    if (deeper?.level === 'danger') return danger(`It holds “${e.name.split('/').at(-1)!.slice(0, 80)}”. ${deeper.reason}`);
    if (deeper) unread ??= deeper;
  }
  return unread;
}

/** Judged by what is in it, whatever it is called. */
export function judgeBytes(d: Buffer, name: string, depth = 2): Finding | null {
  const ext = extension(name), head = d.subarray(0, HEAD).toString('latin1');
  if (PROGRAMS.some((m) => starts(d, m)) && !(starts(d, '4d5a') && d.length < 64)) return danger('It is a program, whatever its name says.');
  if (d.subarray(0x8001, 0x8006).toString('latin1') === 'CD001' || d.subarray(-512).subarray(0, 4).toString('latin1') === 'koly') return danger('It is a disk image, which can hide programs.');
  if (EXPECTED[ext] && !EXPECTED[ext](d)) return danger(`It isn’t really a ${ext.toUpperCase()} file.`);
  if (/^\s*(?:\xef\xbb\xbf)?\s*(?:<!doctype html|<html|<script|<svg)/i.test(head) && !['txt', 'csv', 'log', 'md', 'json', 'css'].includes(ext)) return danger('It is a web page or drawing that can run code.');
  if (starts(d, '504b0304') || starts(d, '504b0506')) return judgeZip(d, depth);
  if (starts(d, '1f8b') && depth) {
    try { const inside = judgeBytes(gunzipSync(d, { maxOutputLength: UNPACK_LIMIT }), '', depth - 1); if (inside?.level === 'danger') return inside; } catch { /* said below */ }
  }
  if (PACKED.some((m) => starts(d, m)) || d.subarray(257, 262).toString('latin1') === 'ustar') return opaque('Tomex can’t look inside this kind of archive.');
  if (starts(d, 'd0cf11e0')) { // Office documents from before 2007, and anything else kept in the same container
    if (inUtf16(d, '_VBA_PROJECT') || inUtf16(d, 'Macros') || inUtf16(d, 'VBA')) return danger('It contains macros, which can run code.');
    if (inUtf16(d, 'EncryptedPackage')) return danger('It is locked with a password, which hides what is inside.');
    if (inUtf16(d, 'Ole10Native') || inUtf16(d, 'ObjectPool')) return opaque('It has another file embedded in it.');
    if (!['doc', 'xls', 'ppt', 'dot', 'xlt', 'pps', 'docx', 'xlsx', 'pptx', 'vsd', 'pub'].includes(ext)) return danger('It is an installer or an unknown kind of document.');
  }
  if (head.includes('%PDF-')) {
    const text = d.toString('latin1');
    if (/\/Launch\b/.test(text)) return danger('This PDF tries to start another program.');
    if (/\/(?:JavaScript|JS)\b/.test(text)) return opaque('This PDF contains code.');
    if (/\/EmbeddedFiles?\b/.test(text)) return opaque('This PDF has other files inside it.');
  }
  if (head.trimStart().startsWith('{\\rt') && /\\obj(?:data|ocx|update)/i.test(d.toString('latin1'))) return opaque('It has another file embedded in it.');
  return null;
}

/** Everything known about a file. "danger" wins over "opaque". */
export function judgeFile(data: Buffer, name: string): Finding | null {
  const byName = judgeName(name);
  if (byName?.level === 'danger') return byName;
  const byBytes = judgeBytes(data, name);
  return byBytes?.level === 'danger' ? byBytes : byName ?? byBytes;
}

/** Control characters and marks that turn text around can make "gnp.exe" read as "exe.png". */
export const plainName = (name: string) => (name.normalize('NFC').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').replace(/[/\\]/g, '_').trim() || 'attachment').slice(0, 200);
