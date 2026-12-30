/**
 * Zero-dependency pure OOXML (.docx / .pptx / .xlsx) & ZIP archive builder.
 */
import { normalizeDeliverableType } from './catalog.js';
import { columnIndexToLetters, evaluateSheetFormulas, parseSheetData, parseSlideDeck, } from './structured-formats.js';
const CRC32_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        tbl[i] = c >>> 0;
    }
    return tbl;
})();
function crc32Bytes(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}
function encodeUtf8(str = '') {
    return new TextEncoder().encode(String(str ?? ''));
}
function escapeXml(str = '') {
    return String(str ?? '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}
export function buildZipArchive(entries = []) {
    const entryList = Array.isArray(entries) ? entries : [];
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;
    for (const entry of entryList) {
        const nameBytes = encodeUtf8(entry.name);
        const dataBytes = entry.data instanceof Uint8Array ? entry.data : encodeUtf8(entry.data || '');
        const crc = crc32Bytes(dataBytes);
        const size = dataBytes.length;
        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, 0, true);
        lv.setUint16(12, 0, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        lh.set(nameBytes, 30);
        localChunks.push(lh, dataBytes);
        const ch = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        ch.set(nameBytes, 46);
        centralChunks.push(ch);
        offset += lh.length + dataBytes.length;
    }
    const centralSize = centralChunks.reduce((a, b) => a + b.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entryList.length, true);
    ev.setUint16(10, entryList.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);
    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let cursor = 0;
    for (const chunk of localChunks) {
        out.set(chunk, cursor);
        cursor += chunk.length;
    }
    for (const chunk of centralChunks) {
        out.set(chunk, cursor);
        cursor += chunk.length;
    }
    out.set(eocd, cursor);
    return out;
}
export function buildDocxBytes(deliverable = {}) {
    const title = String(deliverable?.title || 'Deliverable').trim() || 'Deliverable';
    const type = normalizeDeliverableType(deliverable?.type || 'markdown');
    let lines = [];
    if (type === 'slides') {
        const deck = parseSlideDeck(deliverable?.content || '', title);
        lines = deck.slides.flatMap((s, i) => [
            `Slide ${i + 1}: ${s.title}`,
            ...(s.bullets || []).map((b) => `• ${b}`),
            ...(s.speakerNotes ? [`Notes: ${s.speakerNotes}`] : []),
        ]);
    }
    else if (type === 'sheet') {
        const ev = evaluateSheetFormulas(parseSheetData(deliverable?.content || '', title));
        lines = [
            ev.columns.join(' | '),
            ...ev.evaluatedRows.map((r) => r.map(v => String(v ?? '')).join(' | ')),
        ];
    }
    else {
        lines = String(deliverable?.content || '')
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map(l => l.trimEnd());
    }
    const paraXml = [
        `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>${escapeXml(title)}</w:t></w:r></w:p>`,
        ...lines.map(line => {
            const trimmed = line.trim();
            const isHeading = /^#{1,4}\s+/.test(trimmed);
            const clean = trimmed.replace(/^#{1,4}\s+/, '').trim();
            if (!clean)
                return '<w:p/>';
            return isHeading
                ? `<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`
                : `<w:p><w:r><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`;
        }),
    ].join('');
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paraXml}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    return buildZipArchive([
        { name: '[Content_Types].xml', data: contentTypes },
        { name: '_rels/.rels', data: rels },
        { name: 'word/document.xml', data: documentXml },
    ]);
}
export function buildXlsxBytes(deliverable = {}) {
    const title = String(deliverable?.title || 'Workbook').trim() || 'Workbook';
    const sheet = parseSheetData(deliverable?.content || '', title);
    const evaluated = evaluateSheetFormulas(sheet);
    const rowXmls = [];
    const headerCells = evaluated.columns
        .map((col, cIdx) => {
        const ref = `${columnIndexToLetters(cIdx)}1`;
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(col ?? ''))}</t></is></c>`;
    })
        .join('');
    rowXmls.push(`<row r="1">${headerCells}</row>`);
    evaluated.rows.forEach((row, rIdx) => {
        const rNum = rIdx + 2;
        const cellsXml = evaluated.columns
            .map((_, cIdx) => {
            const ref = `${columnIndexToLetters(cIdx)}${rNum}`;
            const raw = row[cIdx] ?? '';
            const evalVal = evaluated.evaluatedRows[rIdx]?.[cIdx] ?? raw;
            if (typeof raw === 'string' && raw.startsWith('=')) {
                if (typeof evalVal === 'number' && Number.isFinite(evalVal)) {
                    return `<c r="${ref}"><f>${escapeXml(raw.slice(1))}</f><v>${evalVal}</v></c>`;
                }
                return `<c r="${ref}" t="str"><f>${escapeXml(raw.slice(1))}</f><v>${escapeXml(String(evalVal ?? ''))}</v></c>`;
            }
            if (typeof raw === 'number' && Number.isFinite(raw)) {
                return `<c r="${ref}"><v>${raw}</v></c>`;
            }
            const trimmedStr = typeof raw === 'string' ? raw.trim() : '';
            const trimmedNum = trimmedStr && /^-?\d+(?:\.\d+)?$/.test(trimmedStr) && !/^-?0\d/.test(trimmedStr)
                ? Number(trimmedStr)
                : NaN;
            if (Number.isFinite(trimmedNum)) {
                return `<c r="${ref}"><v>${trimmedNum}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(raw ?? ''))}</t></is></c>`;
        })
            .join('');
        rowXmls.push(`<row r="${rNum}">${cellsXml}</row>`);
    });
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`;
    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(title.replace(/[\[\]:*?/\\]/g, '').slice(0, 31) || 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
    return buildZipArchive([
        { name: '[Content_Types].xml', data: contentTypes },
        { name: '_rels/.rels', data: rootRels },
        { name: 'xl/workbook.xml', data: workbookXml },
        { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
        { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
    ]);
}
export function buildPptxBytes(deliverable = {}) {
    const deck = parseSlideDeck(deliverable?.content || '', deliverable?.title || 'Presentation');
    const slides = deck.slides.slice(0, 40);
    const slideIdsXml = [];
    const presRels = [
        '<Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    ];
    const contentTypeOverrides = [
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    ];
    const entries = [];
    slides.forEach((sl, idx) => {
        const num = idx + 1;
        const rId = `rIdS${num}`;
        slideIdsXml.push(`<p:sldId id="${255 + num}" r:id="${rId}"/>`);
        presRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`);
        contentTypeOverrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
        const bulletParas = (sl.bullets && sl.bullets.length ? sl.bullets : [''])
            .map((b) => `<a:p><a:r><a:rPr lang="en-US" sz="2000"/><a:t>• ${escapeXml(b)}</a:t></a:r></a:p>`)
            .join('');
        const calloutPara = sl.callout
            ? `<a:p><a:r><a:rPr lang="en-US" b="1" sz="1800"/><a:t>Takeaway: ${escapeXml(sl.callout)}</a:t></a:r></a:p>`
            : '';
        const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="365125"/><a:ext cx="8229600" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" b="1" sz="3200"/><a:t>${escapeXml(sl.title || `Slide ${num}`)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="1371600"/><a:ext cx="8229600" cy="4800600"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/>${bulletParas}${calloutPara}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
        const speakerNotesText = String(sl.speakerNotes || sl.notes || '').trim();
        const notesRel = speakerNotesText
            ? `\n  <Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${num}.xml"/>`
            : '';
        const slideRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${notesRel}
</Relationships>`;
        entries.push({ name: `ppt/slides/slide${num}.xml`, data: slideXml });
        entries.push({ name: `ppt/slides/_rels/slide${num}.xml.rels`, data: slideRel });
        if (speakerNotesText) {
            contentTypeOverrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
            const notesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeXml(speakerNotesText)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`;
            const notesSlideRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${num}.xml"/>
</Relationships>`;
            entries.push({ name: `ppt/notesSlides/notesSlide${num}.xml`, data: notesXml });
            entries.push({ name: `ppt/notesSlides/_rels/notesSlide${num}.xml.rels`, data: notesSlideRel });
        }
    });
    const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst>
  <p:sldIdLst>${slideIdsXml.join('')}</p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;
    const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="obj">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`;
    const slideLayoutRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;
    const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;
    const slideMasterRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${contentTypeOverrides.join('\n  ')}
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;
    return buildZipArchive([
        { name: '[Content_Types].xml', data: contentTypes },
        { name: '_rels/.rels', data: rootRels },
        { name: 'ppt/presentation.xml', data: presentationXml },
        {
            name: 'ppt/_rels/presentation.xml.rels',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`,
        },
        { name: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
        { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRel },
        { name: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml },
        { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRel },
        ...entries,
    ]);
}
//# sourceMappingURL=ooxml-zip.js.map