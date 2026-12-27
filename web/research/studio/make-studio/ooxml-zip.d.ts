/**
 * Zero-dependency pure OOXML (.docx / .pptx / .xlsx) & ZIP archive builder.
 */
export interface ZipEntryInput {
    name: string;
    data: Uint8Array | string;
}
export declare function buildZipArchive(entries?: ZipEntryInput[]): Uint8Array;
export declare function buildDocxBytes(deliverable?: any): Uint8Array;
export declare function buildXlsxBytes(deliverable?: any): Uint8Array;
export declare function buildPptxBytes(deliverable?: any): Uint8Array;
//# sourceMappingURL=ooxml-zip.d.ts.map