import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const PH = fs.readFileSync('/tmp/secret_phone.txt', 'utf8').trim();
const NO = fs.readFileSync('/tmp/secret_notes.txt', 'utf8').trim();
const files = process.argv.slice(2);
for (const f of files) {
  const data = new Uint8Array(fs.readFileSync(f));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, verbosity: 0 }).promise;
  let txt = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    txt += tc.items.map((i) => i.str).join('\n');
  }
  console.log(f, 'pages=' + doc.numPages, 'phoneLeak=' + txt.includes(PH), 'notesLeak=' + txt.includes(NO), 'chars=' + txt.length);
}
