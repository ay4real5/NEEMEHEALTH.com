/**
 * X12 EDI primitives shared by the 837 generator, the 835 parser, and the
 * 270/271 eligibility round trip.
 *
 * X12 is positional and delimiter-driven. The delimiters are declared in the
 * ISA header, so a parser must read them from the file rather than assume the
 * conventional `*`, `:`, `~`.
 */

export interface X12Delimiters {
  /** Between data elements. ISA byte 4. */
  element: string;
  /** Between components inside a composite. ISA byte 105. */
  component: string;
  /** Ends a segment. ISA byte 106. */
  segment: string;
  /** Repetition separator, 5010 only. ISA byte 83. */
  repetition: string;
}

export const DEFAULT_DELIMITERS: X12Delimiters = {
  element: '*',
  component: ':',
  segment: '~',
  repetition: '^',
};

export interface X12Segment {
  /** Segment identifier, e.g. `NM1`, `CLM`, `SV1`. */
  id: string;
  /** Elements, 1-indexed in the spec but 0-indexed here after the id. */
  elements: string[];
}

/**
 * Read the delimiters out of an ISA header. The ISA segment is fixed-width by
 * design precisely so this is possible before any parsing.
 */
export function detectDelimiters(raw: string): X12Delimiters {
  if (raw.length < 106 || !raw.startsWith('ISA')) {
    return DEFAULT_DELIMITERS;
  }
  return {
    element: raw[3],
    repetition: raw[82],
    component: raw[104],
    segment: raw[105],
  };
}

export function parseX12(raw: string, delimiters?: X12Delimiters): X12Segment[] {
  const d = delimiters ?? detectDelimiters(raw);
  return raw
    .split(d.segment)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((segment) => {
      const parts = segment.split(d.element);
      return { id: parts[0], elements: parts.slice(1) };
    });
}

export function buildSegment(
  id: string,
  elements: (string | number | null | undefined)[],
  delimiters: X12Delimiters = DEFAULT_DELIMITERS,
): string {
  const rendered = elements.map((e) => (e === null || e === undefined ? '' : String(e)));
  // Trailing empty elements are omitted - required by the 5010 implementation guides.
  while (rendered.length > 0 && rendered[rendered.length - 1] === '') {
    rendered.pop();
  }
  return [id, ...rendered].join(delimiters.element) + delimiters.segment;
}

export function buildComposite(
  parts: (string | number | null | undefined)[],
  delimiters: X12Delimiters = DEFAULT_DELIMITERS,
): string {
  const rendered = parts.map((p) => (p === null || p === undefined ? '' : String(p)));
  while (rendered.length > 0 && rendered[rendered.length - 1] === '') {
    rendered.pop();
  }
  return rendered.join(delimiters.component);
}

/** Element access that tolerates a short segment. `index` is 1-based, per the spec. */
export function element(segment: X12Segment, index: number): string {
  return segment.elements[index - 1] ?? '';
}

/** Component inside a composite element. Both indexes are 1-based. */
export function component(
  segment: X12Segment,
  elementIndex: number,
  componentIndex: number,
  delimiters: X12Delimiters = DEFAULT_DELIMITERS,
): string {
  return element(segment, elementIndex).split(delimiters.component)[componentIndex - 1] ?? '';
}

export function findSegment(segments: X12Segment[], id: string): X12Segment | undefined {
  return segments.find((s) => s.id === id);
}

export function findSegments(segments: X12Segment[], id: string): X12Segment[] {
  return segments.filter((s) => s.id === id);
}

/**
 * Split a segment list into loops, each starting at a segment with `startId`.
 * X12 has no explicit loop delimiters - a loop simply runs until the next
 * occurrence of its trigger segment.
 */
export function splitLoops(segments: X12Segment[], startId: string): X12Segment[][] {
  const loops: X12Segment[][] = [];
  let current: X12Segment[] | null = null;
  for (const segment of segments) {
    if (segment.id === startId) {
      if (current) loops.push(current);
      current = [segment];
    } else if (current) {
      current.push(segment);
    }
  }
  if (current) loops.push(current);
  return loops;
}

/**
 * X12 strings are a restricted character set. Delimiters and anything
 * non-printable must be stripped or the receiver's parser desynchronises.
 */
export function sanitizeX12(value: string | null | undefined, maxLength?: number): string {
  if (!value) return '';
  const cleaned = value
    .toUpperCase()
    .replace(/[*~:^|]/g, ' ')
    .replace(/[^A-Z0-9 .,\-()&']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/** ISA fields are fixed-width and space-padded to the right. */
export function padIsa(value: string, length: number): string {
  return value.slice(0, length).padEnd(length, ' ');
}

/** Monetary amounts: no currency symbol, no thousands separator, 2 decimals. */
export function formatAmount(amount: number): string {
  return amount.toFixed(2);
}

export function parseAmount(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isNaN(n) ? 0 : n;
}

/**
 * Control numbers must be unique per submitter across the payer's retention
 * window. Callers should draw these from a persistent sequence, not a random
 * source - this helper only formats.
 */
export function formatControlNumber(sequence: number, width = 9): string {
  return String(sequence % 10 ** width).padStart(width, '0');
}

/** Count segments for the SE01 trailer: everything from ST through SE inclusive. */
export function countTransactionSegments(segmentStrings: string[]): number {
  return segmentStrings.length;
}
