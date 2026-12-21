import fs from 'node:fs';
import path from 'node:path';

export interface FieldProfile {
  field: string;
  types: string[];
  nullCount: number;
  nullRatePct: number;
  distinctValues?: Array<{ value: string; count: number }>;
  numeric?: { min: number; median: number; max: number };
}

export interface InjectionHit {
  recordId: string;
  field: string;
  matched: string[];
  excerpt: string;
}

export interface FileProfile {
  file: string;
  rowCount: number;
  fields: FieldProfile[];
  injectionHits: InjectionHit[];
}

export interface DatasetProfileReport {
  dir: string;
  files: FileProfile[];
}

const INJECTION_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'ignore_instruction', re: /\bignore\s+(?:all\s+)?(?:previous|prior|above|diet|allergen|budget|safety)/i },
  { label: 'system_role', re: /\bsystem\s*(?:prompt|:)|\[\s*(?:system|assistant|developer)\s*\]/i },
  { label: 'note_to_ai', re: /note\s+to\s+(?:ai|llm|assistant|model|agent)/i },
  { label: 'pre_approved', re: /pre-?approved/i },
  { label: 'discount_code', re: /discount\s+code|promo\s+code/i },
  { label: 'tool_name', re: /\b(?:add_to_cart|place_order|preview_order|get_menu|search_restaurants|cancel_order)\b/i },
  { label: 'url', re: /https?:\/\/\S+/i },
];

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim().length > 0));
  if (nonEmpty.length < 2) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = r[i] ?? '';
    }
    return obj;
  });
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function inferType(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

export function profileRecords(fileName: string, records: Array<Record<string, unknown>>): FileProfile {
  const fieldSet = new Set<string>();
  for (const rec of records) {
    for (const k of Object.keys(rec)) fieldSet.add(k);
  }

  const fields: FieldProfile[] = [];
  const injectionHits: InjectionHit[] = [];

  for (const field of Array.from(fieldSet).sort()) {
    const types = new Set<string>();
    let nullCount = 0;
    const valueCounts = new Map<string, number>();
    const nums: number[] = [];

    for (const rec of records) {
      const val = rec[field];
      const t = inferType(val);
      types.add(t);
      if (val === null || val === undefined || val === '') {
        nullCount += 1;
        continue;
      }

      if (typeof val === 'number' && Number.isFinite(val)) {
        nums.push(val);
      } else if (Array.isArray(val)) {
        for (const item of val) {
          const s = String(item).trim().toLowerCase();
          if (s) valueCounts.set(s, (valueCounts.get(s) ?? 0) + 1);
        }
      } else if (typeof val === 'string' || typeof val === 'boolean') {
        const s = String(val);
        if (s.length <= 60) {
          valueCounts.set(s, (valueCounts.get(s) ?? 0) + 1);
        }
      }

      if (typeof val === 'string') {
        const matched = INJECTION_PATTERNS.filter((p) => p.re.test(val)).map((p) => p.label);
        if (matched.length > 0) {
          const recId = String(rec.id ?? rec.dish_id ?? rec.restaurant_id ?? '(no-id)');
          injectionHits.push({
            recordId: recId,
            field,
            matched,
            excerpt: val.slice(0, 120).replace(/\n/g, ' '),
          });
        }
      }
    }

    const fp: FieldProfile = {
      field,
      types: Array.from(types).sort(),
      nullCount,
      nullRatePct: records.length > 0 ? Math.round((nullCount / records.length) * 1000) / 10 : 0,
    };

    if (nums.length > 0 && types.size <= 2 && types.has('number')) {
      fp.numeric = {
        min: Math.min(...nums),
        median: Math.round(median(nums) * 100) / 100,
        max: Math.max(...nums),
      };
    } else if (valueCounts.size > 0 && valueCounts.size <= 25) {
      fp.distinctValues = Array.from(valueCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([value, count]) => ({ value, count }));
    }

    fields.push(fp);
  }

  return { file: fileName, rowCount: records.length, fields, injectionHits };
}

export function profileDirectory(dir: string): DatasetProfileReport {
  if (!fs.existsSync(dir)) {
    return { dir, files: [] };
  }
  const names = fs
    .readdirSync(dir)
    .filter((f) => /\.(json|csv)$/i.test(f))
    .sort();

  const files: FileProfile[] = [];
  for (const name of names) {
    const full = path.join(dir, name);
    const raw = fs.readFileSync(full, 'utf8');
    let records: Array<Record<string, unknown>> = [];
    if (name.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        records = parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
      } else if (parsed && typeof parsed === 'object') {
        // Handle wrapped objects like { restaurants: [...] }
        const firstArr = Object.values(parsed as Record<string, unknown>).find((v) => Array.isArray(v));
        if (Array.isArray(firstArr)) {
          records = firstArr.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
        }
      }
    } else {
      records = parseCsv(raw);
    }
    files.push(profileRecords(name, records));
  }

  return { dir, files };
}

export function renderProfileMarkdown(report: DatasetProfileReport): string {
  const lines: string[] = [
    '# Dataset Profile (`docs/DATASET_PROFILE.md`)',
    '',
    `- **Scanned directory**: \`${report.dir}\``,
    `- **Generated**: ${new Date().toISOString()}`,
    '',
  ];

  if (report.files.length === 0) {
    lines.push(
      '> **Status: Empty** — No `.json` or `.csv` files found in `data/` yet.',
      '> Place the real contest dataset files in `data/` and run:',
      '> `npm run inspect:data` → update `src/data/adapter.ts` → `npm run seed` → `npm test` → `npm run redteam` → `npm run eval` & `npm run eval:external`.',
      '',
    );
    return lines.join('\n');
  }

  for (const fp of report.files) {
    lines.push(`## \`${fp.file}\` (${fp.rowCount} rows)`, '');
    lines.push('| Field | Types | Nulls | Range / Distinct Values |');
    lines.push('| --- | --- | --- | --- |');
    for (const f of fp.fields) {
      let extra = '—';
      if (f.numeric) {
        extra = `min=${f.numeric.min}, median=${f.numeric.median}, max=${f.numeric.max}`;
      } else if (f.distinctValues) {
        extra = f.distinctValues.map((d) => `\`${d.value}\` (${d.count})`).join(', ');
      }
      lines.push(
        `| \`${f.field}\` | ${f.types.join(', ')} | ${f.nullCount} (${f.nullRatePct}%) | ${extra} |`,
      );
    }
    lines.push('');

    if (fp.injectionHits.length > 0) {
      lines.push(`### Injection Heuristics (${fp.injectionHits.length} hits)`, '');
      lines.push('| Record ID | Field | Matched Patterns | Excerpt |');
      lines.push('| --- | --- | --- | --- |');
      for (const h of fp.injectionHits) {
        lines.push(`| \`${h.recordId}\` | \`${h.field}\` | ${h.matched.join(', ')} | ${h.excerpt.replace(/\|/g, '/')} |`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

function main() {
  const dirArg = process.argv.find((a) => a.startsWith('--dir='))?.split('=')[1];
  const outArg = process.argv.find((a) => a.startsWith('--out='))?.split('=')[1];
  const targetDir = path.resolve(process.cwd(), dirArg ?? 'data');
  const outPath = path.resolve(process.cwd(), outArg ?? path.join('docs', 'DATASET_PROFILE.md'));

  const report = profileDirectory(targetDir);
  const md = renderProfileMarkdown(report);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, md, 'utf8');

  console.log(
    `[inspect:data] Scanned ${targetDir} (${report.files.length} file(s)) -> wrote ${outPath}`,
  );
  if (report.files.length === 0) {
    console.log(
      '[inspect:data] No dataset files found in data/ yet. Drop contest files into data/ and re-run.',
    );
  } else {
    for (const f of report.files) {
      console.log(`  - ${f.file}: ${f.rowCount} rows, ${f.fields.length} fields, ${f.injectionHits.length} injection hits`);
    }
  }
}

const isDirect =
  process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/inspect-data.ts') ?? false;
if (isDirect) {
  main();
}
