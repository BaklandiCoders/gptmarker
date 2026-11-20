import { Marker } from '../types/marker';

export function normalize(text: string): string {
  return text.normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\s\u200B-\u200D\uFEFF\u00A0]+/g, ' ')
    .trim();
}

interface TextIndexMap { node: Text; offset: number }
export interface TextIndex { normalizedString: string; mapping: TextIndexMap[] }

export function buildTextIndex(root: Node): TextIndex {
  const chars: Array<{ value: string; point: TextIndexMap }> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest('script,style,noscript,textarea,[contenteditable="true"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const t = node as Text;
    for (let i = 0; i < t.length; i++) chars.push({ value: t.data[i], point: { node: t, offset: i } });
    // Keep block boundaries searchable as spaces (mapped to the next text position).
    const parent = t.parentElement;
    if (parent && /^(P|DIV|LI|PRE|BLOCKQUOTE|H[1-6])$/.test(parent.tagName)) {
      chars.push({ value: ' ', point: { node: t, offset: t.length } });
    }
  }

  let normalizedString = '';
  const mapping: TextIndexMap[] = [];
  let whitespace = false;
  for (const { value, point } of chars) {
    const normalizedChar = value.replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
      .replace(/[\u2010-\u2015]/g, '-').normalize('NFKC');
    if (/[\s\u200B-\u200D\uFEFF\u00A0]/.test(value)) {
      if (normalizedString && !whitespace) { normalizedString += ' '; mapping.push(point); }
      whitespace = true;
    } else {
      whitespace = false;
      for (let i = 0; i < normalizedChar.length; i++) { normalizedString += normalizedChar[i]; mapping.push(point); }
    }
  }
  if (normalizedString.endsWith(' ')) { normalizedString = normalizedString.slice(0, -1); mapping.pop(); }
  return { normalizedString, mapping };
}

function positionOf(index: TextIndex, container: Node, offset: number, isEnd = false): number {
  let found = -1;
  for (let i = 0; i < index.mapping.length; i++) {
    const p = index.mapping[i];
    if (p.node === container && (isEnd ? p.offset >= offset : p.offset >= offset)) { found = i; break; }
  }
  if (found >= 0) return found;
  if (isEnd) {
    for (let i = index.mapping.length - 1; i >= 0; i--) if (index.mapping[i].node === container) return i + 1;
  }
  return -1;
}

function rangeAt(index: TextIndex, start: number, end: number): Range | null {
  if (start < 0 || end <= start || end > index.mapping.length) return null;
  const a = index.mapping[start], b = index.mapping[end - 1];
  try { const range = document.createRange(); range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset + 1); return range; }
  catch { return null; }
}

function messageFor(node: Node): Element | null {
  const el = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  return el?.closest('[data-message-id], [data-testid^="conversation-turn-"]') || null;
}

function messageById(id: string): Element | null {
  return Array.from(document.querySelectorAll('[data-message-id]'))
    .find(element => element.getAttribute('data-message-id') === id) || null;
}

export function createAnchor(range: Range): Partial<Marker> & Pick<Marker, 'text'|'before'|'after'> {
  const message = messageFor(range.startContainer);
  const root = message || document.body;
  const index = buildTextIndex(root);
  let start = positionOf(index, range.startContainer, range.startOffset);
  let end = positionOf(index, range.endContainer, range.endOffset, true);
  // A selection may start/end at a boundary or span multiple message wrappers.
  if (start < 0 || end <= start) {
    const selected = normalize(range.toString());
    const idx = index.normalizedString.indexOf(selected);
    start = idx; end = idx < 0 ? -1 : idx + selected.length;
  }
  const text = range.toString().trim();
  const textNorm = start >= 0 && end > start ? index.normalizedString.slice(start, end).trim() : normalize(text);
  const prefixNorm = start >= 0 ? index.normalizedString.slice(Math.max(0, start - 100), start) : '';
  const suffixNorm = end >= 0 ? index.normalizedString.slice(end, end + 100) : '';
  const turn = range.startContainer.parentElement?.closest('[data-testid^="conversation-turn-"]');
  const turnIndex = turn?.getAttribute('data-testid')?.match(/conversation-turn-(\d+)/)?.[1];
  const rect = range.getBoundingClientRect();
  const scroll = getScrollContainer(range.startContainer.parentElement || document.body);
  const scrollTop = scroll.scrollTop;
  return {
    text, textNorm, before: prefixNorm.slice(-40), after: suffixNorm.slice(0, 40), prefixNorm, suffixNorm,
    messageId: message?.getAttribute('data-message-id') || undefined,
    turnIndex: turnIndex ? Number(turnIndex) : undefined,
    charOffsetInMessage: start >= 0 ? start : undefined,
    absoluteTop: rect.top + scrollTop,
    scrollRatio: scroll.scrollHeight > scroll.clientHeight ? scrollTop / (scroll.scrollHeight - scroll.clientHeight) : 0
  };
}

function quoteSearch(index: TextIndex, marker: Marker): Range | null {
  const haystack = index.normalizedString;
  const quotes = [...new Set([normalize(marker.textNorm || ''), normalize(marker.text)].filter(Boolean))];
  for (const text of quotes) {
    const prefix = normalize(marker.prefixNorm || marker.before || '');
    const suffix = normalize(marker.suffixNorm || marker.after || '');
    let from = 0, best = -1, bestScore = -1;
    while (true) {
      const at = haystack.indexOf(text, from);
      if (at < 0) break;
      let score = 1;
      if (prefix) score += haystack.slice(Math.max(0, at - prefix.length), at).endsWith(prefix) ? 4 : 0;
      if (suffix) score += haystack.slice(at + text.length, at + text.length + suffix.length).startsWith(suffix) ? 4 : 0;
      if (score > bestScore) { best = at; bestScore = score; }
      from = at + 1;
    }
    if (best >= 0) return rangeAt(index, best, best + text.length);
  }
  return null;
}

export function getScrollContainer(el: Element): Element {
  let curr: Element | null = el;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    const s = getComputedStyle(curr);
    if (/(auto|scroll|overlay)/.test(s.overflowY) && curr.scrollHeight > curr.clientHeight + 2) return curr;
    curr = curr.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}

export function findAnchorChain(root: HTMLElement, marker: Marker, scopeOnly = false): { range: Range; strategy: string } | null {
  const message = marker.messageId
    ? messageById(marker.messageId)
    : marker.turnIndex !== undefined ? document.querySelector(`[data-testid="conversation-turn-${marker.turnIndex}"]`) : null;
  if (message) {
    const index = buildTextIndex(message);
    const found = quoteSearch(index, marker);
    if (found) return { range: found, strategy: 'message-quote' };
    const headTail = strategyC_HeadTail(message, marker, index);
    if (headTail) return { range: headTail, strategy: 'message-head-tail' };
    const fuzzy = strategyD_FuzzyMessage(root, marker);
    if (fuzzy) return { range: fuzzy, strategy: 'message-fuzzy' };
  }
  // During virtual-scroll scans, skip rebuilding an index for the whole page
  // on every scroll. A stable ChatGPT message/turn ID is enough to scope lookup.
  if (scopeOnly && (marker.messageId || marker.turnIndex !== undefined)) return null;
  const pageIndex = buildTextIndex(root);
  const found = quoteSearch(pageIndex, marker);
  if (found) return { range: found, strategy: 'page-quote' };
  const headTail = strategyC_HeadTail(root, marker, pageIndex);
  return headTail ? { range: headTail, strategy: 'page-head-tail' } : null;
}

// Kept as named helpers for older local fixtures and previously saved links.
export function strategyA_NormContext(root: Element, marker: Marker, index = buildTextIndex(root)): Range | null {
  if (!marker.prefixNorm && !marker.before && !marker.suffixNorm && !marker.after) return null;
  return quoteSearch(index, marker);
}
export function strategyB_NormText(root: Element, marker: Marker, index = buildTextIndex(root)): Range | null {
  return quoteSearch(index, { ...marker, prefixNorm: '', suffixNorm: '', before: '', after: '' });
}
export function strategyC_HeadTail(root: Element, marker: Marker, index = buildTextIndex(root)): Range | null {
  const text = normalize(marker.textNorm || marker.text);
  if (text.length < 80) return null;
  const head = text.slice(0, 40), tail = text.slice(-40);
  const start = index.normalizedString.indexOf(head);
  const end = start < 0 ? -1 : index.normalizedString.indexOf(tail, start + head.length);
  return end >= 0 && end - start < text.length * 2 ? rangeAt(index, start, end + tail.length) : null;
}
export function strategyD_FuzzyMessage(root: Element, marker: Marker): Range | null {
  const message = marker.messageId ? messageById(marker.messageId) : null;
  if (!message) return null;
  const index = buildTextIndex(message);
  const exact = quoteSearch(index, marker);
  if (exact) return exact;
  const quote = normalize(marker.textNorm || marker.text);
  if (quote.length < 8) return null;
  const source = index.normalizedString;
  const bigrams = (text: string) => {
    const counts = new Map<string, number>();
    for (let i = 0; i < text.length - 1; i++) counts.set(text.slice(i, i + 2), (counts.get(text.slice(i, i + 2)) || 0) + 1);
    return counts;
  };
  const sourceSize = bigrams(quote);
  let bestScore = 0, bestStart = -1, bestLength = quote.length;
  const minLength = Math.max(8, Math.floor(quote.length * 0.8));
  const maxLength = Math.min(source.length, Math.ceil(quote.length * 1.2));
  const step = Math.max(1, Math.floor(quote.length / 24));
  for (let start = 0; start <= source.length - minLength; start += step) {
    for (let length = minLength; length <= maxLength; length += Math.max(1, Math.floor(quote.length / 12))) {
      const candidate = source.slice(start, start + length);
      const counts = bigrams(candidate);
      let common = 0;
      for (const [pair, count] of sourceSize) common += Math.min(count, counts.get(pair) || 0);
      const score = 2 * common / Math.max(1, quote.length + candidate.length - 2);
      if (score > bestScore) { bestScore = score; bestStart = start; bestLength = length; }
    }
  }
  return bestScore >= 0.65 ? rangeAt(index, bestStart, bestStart + bestLength) : null;
}
export function strategyE_Structural(root: Element, marker: Marker): Range | null {
  return strategyD_FuzzyMessage(root, marker);
}
