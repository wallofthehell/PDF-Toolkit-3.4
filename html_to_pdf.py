import os
import re
import sys
import pymupdf


def read_text_smart(path):
    with open(path, "rb") as f:
        data = f.read()
    if not data:
        return ""
    if data.startswith(b"\xef\xbb\xbf"):
        return data[3:].decode("utf-8", errors="replace")
    if data.startswith(b"\xff\xfe"):
        return data[2:].decode("utf-16-le", errors="replace")
    if data.startswith(b"\xfe\xff"):
        return data[2:].decode("utf-16-be", errors="replace")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("cp949", errors="replace")


def html_to_pdf(html_path, pdf_path):
    abs_html = os.path.abspath(html_path)
    abs_pdf = os.path.abspath(pdf_path)
    html_text = read_text_smart(abs_html)

    # Archives for Korean fonts and relative local assets
    arch_dirs = []
    fonts_dir = r"C:\Windows\Fonts"
    if os.path.isdir(fonts_dir):
        arch_dirs.append(fonts_dir)
    html_dir = os.path.dirname(abs_html)
    if html_dir and os.path.isdir(html_dir):
        arch_dirs.append(html_dir)
    archive = pymupdf.Archive(arch_dirs) if arch_dirs else None

    font_rules = []
    if os.path.exists(os.path.join(fonts_dir, "malgun.ttf")):
        font_rules.append(
            '@font-face { font-family: "Malgun Gothic"; src: url("malgun.ttf"); font-weight: normal; }\n'
            '@font-face { font-family: "맑은 고딕"; src: url("malgun.ttf"); font-weight: normal; }'
        )
    if os.path.exists(os.path.join(fonts_dir, "malgunbd.ttf")):
        font_rules.append(
            '@font-face { font-family: "Malgun Gothic"; src: url("malgunbd.ttf"); font-weight: bold; }\n'
            '@font-face { font-family: "맑은 고딕"; src: url("malgunbd.ttf"); font-weight: bold; }'
        )
    elif os.path.exists(os.path.join(fonts_dir, "malgun.ttf")):
        font_rules.append(
            '@font-face { font-family: "Malgun Gothic"; src: url("malgun.ttf"); font-weight: bold; }'
        )

    user_css = "\n".join(font_rules) + "\n" + """
html, body, p, div, span, li, td, th, pre, code, h1, h2, h3, h4, h5, h6 {
    font-family: "Malgun Gothic", "맑은 고딕", sans-serif;
}
"""

    is_landscape = bool(re.search(r"@page\s*\{[^}]*\blandscape\b", html_text, re.IGNORECASE))
    mediabox = pymupdf.paper_rect("a4-l" if is_landscape else "a4")
    where = mediabox + (36, 36, -36, -36)

    story = pymupdf.Story(html=html_text, user_css=user_css, archive=archive)
    tmp_raw = abs_pdf + ".raw.pdf"
    writer = pymupdf.DocumentWriter(tmp_raw)
    try:
        more = True
        page_guard = 0
        while more and page_guard < 500:
            page_guard += 1
            dev = writer.begin_page(mediabox)
            more, _ = story.place(where)
            story.draw(dev, None)
            writer.end_page()
    finally:
        writer.close()

    try:
        doc = pymupdf.open(tmp_raw)
        try:
            doc.subset_fonts()
            doc.save(abs_pdf, garbage=4, deflate=True)
        finally:
            doc.close()
    finally:
        if os.path.exists(tmp_raw):
            try:
                os.remove(tmp_raw)
            except OSError:
                pass


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: html_to_pdf.py <input.html> <output.pdf>")
        sys.exit(2)
    html_to_pdf(sys.argv[1], sys.argv[2])
    sys.exit(0)
