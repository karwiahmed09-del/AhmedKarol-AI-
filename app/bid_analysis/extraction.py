"""Safe, bounded text extraction and OCR for procurement documents."""
from __future__ import annotations

import csv
import io
import re
import zipfile
from dataclasses import dataclass
from pathlib import PurePath

from docx import Document
from openpyxl import load_workbook
from pypdf import PdfReader

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_TEXT_CHARS = 1_200_000
MAX_PDF_PAGES = 300
MAX_OCR_PAGES = 20
MIN_PAGE_TEXT_CHARS = 30
MAX_ARCHIVE_EXPANDED_BYTES = 100 * 1024 * 1024
ALLOWED_EXTENSIONS = {"pdf", "docx", "xlsx", "csv", "txt"}
OCR_LANGUAGES = ("ara", "fra", "eng")


@dataclass(frozen=True)
class ExtractedDocument:
    file_name: str
    extension: str
    text: str
    page_count: int | None
    truncated: bool
    warnings: tuple[str, ...]


def sanitize_file_name(name: str) -> str:
    value = str(name or "").replace("\\", "/").split("/")[-1]
    value = re.sub(r"[\x00-\x1f\x7f]", "_", value).strip()
    value = value[:180]
    if not value or value in {".", ".."}:
        raise ValueError("A valid document filename is required")
    extension = PurePath(value).suffix.lower().lstrip(".")
    if extension not in ALLOWED_EXTENSIONS:
        raise ValueError("Unsupported format. Use PDF, DOCX, XLSX, CSV or TXT.")
    return value


def _validate_archive(data: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
            if len(infos) > 5000:
                raise ValueError("Document archive contains too many entries")
            expanded = sum(item.file_size for item in infos)
            if expanded > MAX_ARCHIVE_EXPANDED_BYTES:
                raise ValueError("Expanded document content exceeds the safety limit")
            for item in infos:
                if item.file_size > 0 and item.compress_size == 0:
                    raise ValueError("Invalid compressed document entry")
                if item.compress_size and item.file_size / item.compress_size > 200:
                    raise ValueError("Document compression ratio exceeds the safety limit")
    except zipfile.BadZipFile as exc:
        raise ValueError("The DOCX/XLSX file is damaged or is not a valid Office archive") from exc


def _ocr_pdf_page(pdfium_document, page_index: int, pytesseract_module, language: str) -> str:
    page = pdfium_document[page_index]
    bitmap = page.render(scale=2.0)
    try:
        image = bitmap.to_pil()
        return pytesseract_module.image_to_string(
            image,
            lang=language,
            config="--psm 6",
        ).strip()
    finally:
        bitmap.close()
        page.close()


def extract_document(file_name: str, data: bytes) -> ExtractedDocument:
    safe_name = sanitize_file_name(file_name)
    if not isinstance(data, (bytes, bytearray)) or not data:
        raise ValueError("The uploaded document is empty")
    if len(data) > MAX_FILE_BYTES:
        raise ValueError("Document exceeds the 25 MiB upload limit")
    raw_bytes = bytes(data)
    ext = PurePath(safe_name).suffix.lower().lstrip(".")
    warnings: list[str] = []
    page_count: int | None = None

    if ext == "pdf":
        if not raw_bytes.startswith(b"%PDF-"):
            raise ValueError("The file extension is PDF but its content is not a PDF")
        try:
            reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
            if reader.is_encrypted:
                raise ValueError("Password-protected PDFs are not supported; upload an unlocked copy")
            page_count = len(reader.pages)
            pages = []
            pdfium_document = None
            pytesseract_module = None
            ocr_language = ""
            ocr_unavailable = False
            ocr_pages_processed = 0

            for index, page in enumerate(reader.pages[:MAX_PDF_PAGES], start=1):
                try:
                    text = page.extract_text(extraction_mode="layout") or page.extract_text() or ""
                except KeyError as exc:
                    # A valid blank PDF page may omit /Contents entirely.
                    if str(exc).strip("'") != "/Contents":
                        raise
                    text = ""
                    warnings.append(f"PDF page {index} contains no text content")

                if len(text.strip()) < MIN_PAGE_TEXT_CHARS:
                    if index <= MAX_OCR_PAGES and not ocr_unavailable:
                        try:
                            if pdfium_document is None:
                                import pypdfium2 as pdfium
                                import pytesseract

                                pdfium_document = pdfium.PdfDocument(raw_bytes)
                                pytesseract_module = pytesseract
                                available = set(pytesseract.get_languages(config=""))
                                selected = [language for language in OCR_LANGUAGES if language in available]
                                ocr_language = "+".join(selected) if selected else "eng"

                            ocr_text = _ocr_pdf_page(
                                pdfium_document,
                                index - 1,
                                pytesseract_module,
                                ocr_language,
                            )
                            if ocr_text:
                                text = ocr_text
                                ocr_pages_processed += 1
                                warnings.append(f"PDF page {index} was OCR-processed ({ocr_language})")
                            else:
                                warnings.append(f"PDF page {index} appears scanned; OCR found no readable text")
                        except Exception:
                            ocr_unavailable = True
                            warnings.append(
                                "OCR could not run; install Tesseract with Arabic, French and English language data."
                            )
                    elif index > MAX_OCR_PAGES:
                        warnings.append(f"OCR is limited to the first {MAX_OCR_PAGES} scanned pages")

                pages.append(f"[PAGE {index}]\n{text.strip()}")

            if pdfium_document is not None:
                pdfium_document.close()
            if page_count > MAX_PDF_PAGES:
                warnings.append(f"Only the first {MAX_PDF_PAGES} of {page_count} PDF pages were extracted")
            extracted = "\n\n".join(pages)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError("The PDF is damaged or could not be parsed") from exc
    elif ext in {"docx", "xlsx"}:
        _validate_archive(raw_bytes)
        if ext == "docx":
            try:
                document = Document(io.BytesIO(raw_bytes))
                chunks = [paragraph.text for paragraph in document.paragraphs if paragraph.text.strip()]
                for table_index, table in enumerate(document.tables, start=1):
                    chunks.append(f"[TABLE {table_index}]")
                    chunks.extend(" | ".join(cell.text.strip() for cell in row.cells) for row in table.rows)
                extracted = "\n".join(chunks)
            except Exception as exc:
                raise ValueError("The DOCX file is damaged or could not be parsed") from exc
        else:
            try:
                workbook = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
                chunks = []
                for sheet in workbook.worksheets[:100]:
                    chunks.append(f"[SHEET: {sheet.title}]")
                    for row in sheet.iter_rows(values_only=True):
                        cells = [str(value).strip() if value is not None else "" for value in row]
                        if any(cells):
                            chunks.append(" | ".join(cells))
                page_count = len(workbook.worksheets)
                if page_count > 100:
                    warnings.append("Only the first 100 worksheets were extracted")
                workbook.close()
                extracted = "\n".join(chunks)
            except Exception as exc:
                raise ValueError("The XLSX file is damaged or could not be parsed") from exc
    elif ext == "csv":
        try:
            decoded = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            decoded = raw_bytes.decode("cp1252", errors="replace")
            warnings.append("CSV encoding was not UTF-8; Windows-1252 fallback was used")
        try:
            rows = csv.reader(io.StringIO(decoded), strict=True)
            extracted = "\n".join(" | ".join(cell.strip() for cell in row) for row in rows)
        except csv.Error:
            extracted = decoded
            warnings.append("CSV structure could not be normalized; raw text was retained")
    else:
        try:
            extracted = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            extracted = raw_bytes.decode("utf-8", errors="replace")
            warnings.append("Some invalid UTF-8 bytes were replaced during text extraction")

    extracted = extracted.replace("\x00", "").strip()
    truncated = len(extracted) > MAX_TEXT_CHARS
    if truncated:
        extracted = extracted[:MAX_TEXT_CHARS]
        warnings.append(f"Extracted text was capped at {MAX_TEXT_CHARS:,} characters")
    if len(extracted) < 20:
        warnings.append("Very little text was extracted; this may be a scanned document requiring OCR")
    return ExtractedDocument(safe_name, ext, extracted, page_count, truncated, tuple(warnings))
