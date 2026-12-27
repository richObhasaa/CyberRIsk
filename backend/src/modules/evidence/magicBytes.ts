import crypto from "crypto";

export interface VerifiedFileType {
  ext: "pdf" | "png" | "jpg" | "docx" | "txt";
  mime: string;
}

const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PE_MAGIC = Buffer.from([0x4d, 0x5a]); // MZ
const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]); // \x7fELF

const DOCX_WORD_MARKER = Buffer.from("word/", "utf8");
const DOCX_CONTENT_TYPES_MARKER = Buffer.from("[Content_Types].xml", "utf8");

const HTML_OR_SCRIPT_PATTERN = /(<\s*script|<\s*html|<!doctype\s+html)/i;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function startsWithBytes(buf: Buffer, magic: Buffer): boolean {
  return buf.length >= magic.length && buf.subarray(0, magic.length).equals(magic);
}

export function detectVerifiedFileType(buf: Buffer): VerifiedFileType | null {
  if (!buf || buf.length === 0) {
    return null;
  }

  // Explicitly reject executable binary signatures first (MZ is valid ASCII).
  if (startsWithBytes(buf, PE_MAGIC) || startsWithBytes(buf, ELF_MAGIC)) {
    return null;
  }

  if (startsWithBytes(buf, PDF_MAGIC)) {
    return { ext: "pdf", mime: "application/pdf" };
  }

  if (startsWithBytes(buf, PNG_MAGIC)) {
    return { ext: "png", mime: "image/png" };
  }

  if (startsWithBytes(buf, JPEG_MAGIC)) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  if (startsWithBytes(buf, ZIP_MAGIC)) {
    if (
      buf.includes(DOCX_WORD_MARKER) ||
      buf.includes(DOCX_CONTENT_TYPES_MARKER)
    ) {
      return {
        ext: "docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    }
    return null;
  }

  // Reject binary payloads containing null bytes.
  if (buf.includes(0x00)) {
    return null;
  }

  let decoded: string;
  try {
    decoded = STRICT_UTF8_DECODER.decode(buf);
  } catch {
    return null;
  }

  if (HTML_OR_SCRIPT_PATTERN.test(decoded)) {
    return null;
  }

  return { ext: "txt", mime: "text/plain" };
}

export function computeSha256(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}
