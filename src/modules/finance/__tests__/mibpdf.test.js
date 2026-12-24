import { describe, it, expect } from 'vitest';
import { readPdfStatement, readStatement } from '../parse';

/** Made-up statement, as words with places: one array per line, [x, text]. */
const words = (lines) => lines.flatMap((l, i) => l.map(([x, s]) => ({ page: 1, x, y: 800 - i * 12, s })));
const row = (posted, value, type, amount, balance) => [[30, posted], [100, value], [200, type], [520, amount], [640, balance]];
const lines = [
  [[30, 'Statement of Account']],
  [[400, 'Account'], [500, ':'], [520, '90400000000001234']],
  [[400, 'Currency'], [500, ':'], [520, 'Maldivian Rufiyaa']],
  [[30, 'Posted Date'], [100, 'Value Date'], [200, 'Description'], [520, 'Debit'], [580, 'Credit'], [640, 'Balance']],
  row('2026-01-01', '2026-01-01', '**B/F Balance', '1,000.00', '1,000.00'),
  row('2026-01-02', '2026-01-03', 'POS Payment', '76.00', '924.00'),
  [[200, '1-100000001 | 03-01-2026 01-38-56']],
  [[200, '73600000-400000@SAMPLE MART | Sample']],
  [[240, 'This is a computer generated statement']],
  row('2026-01-04', '2026-01-04', 'Favara Transfer Web', '400.00', '524.00'),
  [[200, '1-800000002 | 04-01-2026 11-18-49']],
  [[200, 'MADVIPS20260104111846 ab5cd11ea78 | BML -']],
  [[200, 'SAMPLE PERSON, -']],
  [[470, 'Total'], [520, '476.00'], [580, '1,000.00']],
];
const csv = `"POSTED DATE","VALUE DATE","TRANSACTION TYPE",REFERENCE,DESCRIPTION,AMOUNT,"RUNNING BALANCE"
"2026-01-01 00:00:00","2026-01-01 00:00:00","**B/F Balance",,,1000,1000
"2026-01-02 00:00:00","2026-01-03 00:00:00","POS Payment",1-100000001,"03-01-2026 01-38-56 | 73600000-400000@SAMPLE MART | Sample",-76,924
"2026-01-04 00:00:00","2026-01-04 00:00:00","Favara Transfer Web",1-800000002,"04-01-2026 11-18-49 | MADVIPS20260104111846 ab5cd11ea78 | BML - SAMPLE PERSON, -",-400,524`;

describe('MIB PDF statement', () => {
  it('reads the same rows as the CSV', () => {
    const pdf = readPdfStatement(words(lines), 'statement.pdf');
    expect(pdf.bank).toBe('MIB');
    expect(pdf.rows).toEqual(readStatement(csv, '90400000000001234.csv').rows);
  });

  it('reads nothing when a row is missing', () => {
    const short = lines.filter((l) => l[2]?.[1] !== 'Favara Transfer Web');
    expect(() => readPdfStatement(words(short), 'statement.pdf')).toThrow(/add up/);
  });
});
