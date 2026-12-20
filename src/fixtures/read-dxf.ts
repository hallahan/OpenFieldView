// Test support: a DXF file read back into its records, to check what the
// writer wrote. Not a DXF reader for real drawings.

export interface DxfRecord {
  /** What follows group 0: LINE, LAYER, SECTION and so on. */
  type: string;
  /** Every group of the record, in order. */
  groups: [number, string][];
  /** The first value of a group, as text. */
  get(code: number): string | undefined;
  /** The first value of a group, as a number. */
  num(code: number): number;
  /** Every value of a group. */
  all(code: number): string[];
}

export interface DxfFile {
  text: string;
  records: DxfRecord[];
  /** The records of a section, without its opening and closing ones. */
  section(name: string): DxfRecord[];
  /** Header variables: the groups that follow each $NAME. */
  header: Map<string, [number, string][]>;
}

export function readDxf(bytes: Uint8Array): DxfFile {
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  const lines = text.split('\r\n');
  const records: DxfRecord[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1];
    if (code === 0) {
      const groups: [number, string][] = [];
      records.push({
        type: value,
        groups,
        get: (c) => groups.find(([k]) => k === c)?.[1],
        num: (c) => Number(groups.find(([k]) => k === c)?.[1]),
        all: (c) => groups.filter(([k]) => k === c).map(([, v]) => v),
      });
    } else records[records.length - 1]?.groups.push([code, value]);
  }
  const section = (name: string) => {
    const start = records.findIndex((r) => r.type === 'SECTION' && r.get(2) === name);
    if (start < 0) return [];
    const end = records.findIndex((r, i) => i > start && r.type === 'ENDSEC');
    return records.slice(start + 1, end);
  };
  const header = new Map<string, [number, string][]>();
  const head = records.find((r) => r.type === 'SECTION' && r.get(2) === 'HEADER');
  let current: [number, string][] | undefined;
  for (const [code, value] of head?.groups ?? []) {
    if (code === 9) header.set(value, (current = []));
    else if (code !== 2 || current) current?.push([code, value]);
  }
  return { text, records, section, header };
}
