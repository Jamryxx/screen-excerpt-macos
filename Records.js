// The current session's TXT is both the transcript and its duplicate history.
const RECORD_FILE_NAME = '记录.txt';

function cleanPage(text) {
  return text.replace(/\u2029/gu, '\n\n').split(/\r\n?|[\n\u0085\u2028]/u)
    .map(line => line.trim())
    .join('\n').trim().replace(/\n{3,}/g, '\n\n');
}

function pageKey(text) {
  // PDF zoom and line wrapping can change whitespace without changing the page.
  return text.normalize('NFKC').replace(/[\s\u00ad\u200b\ufeff]/gu, '');
}

function recordEntries(text) {
  return text.split(/(?:\r?\n)[\t ]*(?:\r?\n)+/u).filter(chunk => pageKey(chunk));
}

// Common OCR punctuation can change between views. Keep separators inside numbers.
const OCR_PUNCTUATION = /[、。·•!?;“”‘’"()[\]{}《》「」『』]|[.,:](?!\d)|(?<!\d)[.,:]/gu;

function overlapKey(key) {
  const compact = key.replace(OCR_PUNCTUATION, '');
  if (!/\p{Script=Han}/u.test(compact)) return compact;
  // Vision may switch between traditional and simplified glyphs for the same line.
  const simplified = $(compact).stringByApplyingTransformReverse('Traditional-Simplified', false).js;
  return simplified && simplified.length === compact.length ? simplified : compact;
}

function substantialOverlap(key) {
  const characters = key.match(/[\p{L}\p{N}]/gu) || [];
  const cjk = key.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || [];
  return characters.length + cjk.length * 2 >= 24;
}

function prefixAtEnd(history, page) {
  // Match the longest page prefix at the very end of the recorded text.
  const fallback = new Uint32Array(page.length);
  for (let index = 1, length = 0; index < page.length; index += 1) {
    while (length && page[index] !== page[length]) length = fallback[length - 1];
    if (page[index] === page[length]) length += 1;
    fallback[index] = length;
  }
  let length = 0;
  for (let index = Math.max(0, history.length - page.length); index < history.length; index += 1) {
    while (length && history[index] !== page[length]) length = fallback[length - 1];
    if (history[index] === page[length]) length += 1;
  }
  return length;
}

function newPageText(page, key, recordedKey, overlap) {
  // Locate the matched characters in the original OCR text, including its line wraps.
  let end = overlap;
  for (const mark of key.matchAll(OCR_PUNCTUATION)) {
    if (mark.index >= end) break;
    end += mark[0].length;
  }

  let position = 0;
  for (const cluster of page.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    position += pageKey(cluster[0]).length;
    if (position < end) continue;
    // Keep the whole original character if a compatibility form expanded across the cut.
    const rest = page.slice(cluster.index + (position === end ? cluster[0].length : 0));
    const savedPunctuation = recordedKey.match(/[.,!?;:、。·•”’」』》)\]]+$/u);
    const nextPunctuation = rest.match(/^[\t ]*([.,!?;:，．！？；：、。·•”’」』》）)\]】]+)/u);
    if (!savedPunctuation || !nextPunctuation) return rest;
    // Skip only punctuation attached to the repeated text on the same OCR line.
    const space = nextPunctuation[0].length - nextPunctuation[1].length;
    return rest.slice(space + Math.min(savedPunctuation[0].length, nextPunctuation[1].length));
  }
  return null;
}

const CJK_TEXT = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff01-\\uff65]';
const ENDS_IN_CJK = new RegExp(`${CJK_TEXT}$`, 'u');
const STARTS_IN_CJK = new RegExp(`^${CJK_TEXT}`, 'u');

function wrappedLineSpace(left, right) {
  if (ENDS_IN_CJK.test(left) && STARTS_IN_CJK.test(right)) return '';
  if (/[([{“‘「『《\-‐]$/u.test(left) || /^[,.;:!?，。！？、；：)\]}”’」』》]/u.test(right)) return '';
  return ' ';
}

function errorMessage(error, fallback) {
  return error && !error.isNil() ? error.localizedDescription.js : fallback;
}

class RecordFile {
  constructor(folder, name = RECORD_FILE_NAME) {
    this.folder = folder;
    this.path = `${folder}/${name}`;
    this.savedViews = new Set();
  }

  static forNewSession(folder, previousPath, date = new Date()) {
    const pad = value => String(value).padStart(2, '0');
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('-');
    const base = `记录-${day}_${time}`;
    const files = $.NSFileManager.defaultManager;
    let record = new RecordFile(folder, `${base}.txt`);
    for (let sequence = 2; record.path === previousPath || files.fileExistsAtPath(record.path); sequence += 1) {
      record = new RecordFile(folder, `${base}-${sequence}.txt`);
    }
    return record;
  }

  createFolder() {
    const error = $();
    const ok = $.NSFileManager.defaultManager.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(
      this.folder, true, $(), error
    );
    if (!ok) throw new Error(errorMessage(error, '无法创建记录文件夹。'));
  }

  read() {
    const error = $();
    const nativeText = $.NSString.stringWithContentsOfFileEncodingError(this.path, $.NSUTF8StringEncoding, error);
    if (nativeText.isNil()) {
      if (!error.isNil() && error.domain.js === 'NSCocoaErrorDomain' &&
          Number(error.code) === Number($.NSFileReadNoSuchFileError)) return {exists: false, text: ''};
      throw new Error(errorMessage(error, '无法读取记录文件。'));
    }
    return {exists: true, text: nativeText.js};
  }

  write(text) {
    this.createFolder();
    const error = $();
    const ok = $(text).writeToFileAtomicallyEncodingError(this.path, true, $.NSUTF8StringEncoding, error);
    if (!ok) throw new Error(errorMessage(error, '无法写入记录文件。'));
  }

  ensureExists() {
    if (!this.read().exists) this.write('');
  }

  append(candidate) {
    const page = cleanPage(candidate);
    const key = pageKey(page);
    const {text} = this.read();
    const entries = recordEntries(text).map(pageKey);
    const recordedKey = entries.join('');
    const stats = {count: entries.length, characters: recordedKey.length};
    if (!key) return {kind: 'empty', ...stats};
    const duplicate = {kind: 'duplicate', ...stats};
    if (entries.includes(key) || (this.savedViews.has(key) && recordedKey.includes(key))) return duplicate;

    const recorded = overlapKey(recordedKey);
    const incoming = overlapKey(key);
    // An old viewport can span several TXT entries after previous overlaps were trimmed.
    if (substantialOverlap(incoming) && recorded.includes(incoming)) return duplicate;

    const overlap = prefixAtEnd(recorded, incoming);
    const remainder = substantialOverlap(incoming.slice(0, overlap)) ? newPageText(page, key, recordedKey, overlap) : null;
    const novel = remainder === null ? page : remainder.trimStart();
    if (!pageKey(novel)) return duplicate;

    const previous = text.trimEnd();
    let separator = '';
    if (previous) {
      if (remainder === null) separator = '\n';
      else if (/^\s*\n[\t ]*\n/u.test(remainder)) separator = '\n\n';
      else if (/^\s/u.test(remainder)) separator = wrappedLineSpace(previous, novel);
    }
    const next = `${previous}${separator}${novel}\n`;
    this.write(next);
    this.savedViews.add(key);
    return {kind: 'saved', count: recordEntries(next).length, characters: pageKey(next).length};
  }
}

function rowsInReadingOrder(lines) {
  const sorted = lines.slice().sort((a, b) => a.middle - b.middle || a.left - b.left);
  const rows = [];
  for (const line of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(line.middle - row.middle) <= Math.min(line.height, row.height) * 0.5) {
      row.lines.push(line);
    } else {
      rows.push({middle: line.middle, height: line.height, lines: [line]});
    }
  }
  return rows.map(row => ({middle: row.middle, height: row.height,
    text: row.lines.sort((a, b) => a.left - b.left).map(line => line.text).join(' ')}));
}

function paragraphsInReadingOrder(lines) {
  const rows = rowsInReadingOrder(lines);
  if (rows.length < 2) return rows.map(row => row.text);
  const spacing = rows.slice(1).map((row, index) => ({
    distance: row.middle - rows[index].middle,
    height: (rows[index].height + row.height) / 2
  }));
  const typical = spacing.filter(pair => pair.distance <= pair.height * 2.45)
    .map(pair => pair.distance).sort((a, b) => a - b);
  const bodySpacing = typical[Math.floor((typical.length - 1) * 0.35)];
  const paragraphs = [rows[0].text];
  spacing.forEach((pair, index) => {
    const row = rows[index + 1];
    const threshold = bodySpacing ? Math.max(bodySpacing * 1.3, pair.height * 1.8) : pair.height * 2.85;
    if (pair.distance > threshold) {
      paragraphs.push(row.text);
      return;
    }
    const last = paragraphs.length - 1;
    paragraphs[last] += wrappedLineSpace(paragraphs[last], row.text) + row.text;
  });
  return paragraphs;
}

function columnSplit(lines) {
  if (lines.length < 6) return null;
  const minX = Math.min(...lines.map(line => line.left));
  const maxX = Math.max(...lines.map(line => line.right));
  const width = maxX - minX;
  const padding = width * 0.0125;
  let best = null;

  for (let step = 7; step <= 13; step += 1) {
    const gutter = minX + width * step / 20;
    const left = [];
    const right = [];
    const spanning = [];
    for (const line of lines) {
      if (line.right <= gutter - padding) left.push(line);
      else if (line.left >= gutter + padding) right.push(line);
      else spanning.push(line);
    }
    if (left.length < 3 || right.length < 3) continue;
    const mainLeft = left.filter(line => line.right - line.left >= width * 0.2);
    const mainRight = right.filter(line => line.right - line.left >= width * 0.2);
    if (mainLeft.length < 3 || mainRight.length < 3) continue;

    const intersectsRow = (line, column) => column.some(other =>
      Math.abs(line.middle - other.middle) <= Math.max(line.height, other.height) * 0.85
    );
    // Spanning headings are usable as separators only when they occupy their own rows.
    if (spanning.some(line => intersectsRow(line, mainLeft) || intersectsRow(line, mainRight))) continue;
    const paired = Math.min(
      mainLeft.filter(line => intersectsRow(line, mainRight)).length,
      mainRight.filter(line => intersectsRow(line, mainLeft)).length
    );
    if (paired < 3 || paired < Math.max(mainLeft.length, mainRight.length) * 0.4) continue;
    const score = paired * 2 + left.length + right.length - spanning.length;
    if (!best || score > best.score) best = {left, right, spanning, score};
  }
  return best;
}

function pageInReadingOrder(lines) {
  const columns = columnSplit(lines);
  if (!columns) return paragraphsInReadingOrder(lines).join('\n\n');

  const result = [];
  let previous = -Infinity;
  const appendColumns = boundary => {
    for (const column of [columns.left, columns.right]) {
      result.push(...paragraphsInReadingOrder(column.filter(line => line.middle >= previous && line.middle < boundary)));
    }
    previous = boundary;
  };
  for (const line of columns.spanning.sort((a, b) => a.middle - b.middle)) {
    appendColumns(line.middle);
    result.push(line.text);
  }
  appendColumns(Infinity);
  return result.join('\n\n');
}

// A settled image needs one OCR pass. If a cursor or animation keeps pixels moving,
// two consecutive matching OCR results can also confirm that the text has settled.
class FrameGate {
  constructor() {
    this.lastFrame = null;
    this.frameHandled = false;
    this.lastReadAt = null;
    this.pendingKey = null;
    this.lastAcceptedKey = null;
  }

  sample(frame, now, framesEqual) {
    if (!this.lastFrame) this.lastReadAt = now;
    const stable = this.lastFrame !== null && framesEqual(frame, this.lastFrame);
    this.lastFrame = frame;
    if (!stable) this.frameHandled = false;
    if (this.frameHandled || (!stable && now - this.lastReadAt < 1000)) return null;
    this.lastReadAt = now;
    return {stable};
  }

  accept(text, sample, commit) {
    const key = pageKey(text);
    const ready = sample.stable || (key && key === this.pendingKey);
    this.pendingKey = key || null;
    if (!ready) return;
    if (key && key !== this.lastAcceptedKey) commit(text);
    this.lastAcceptedKey = key;
    this.frameHandled = sample.stable;
  }
}
