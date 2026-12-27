"""Read native schematic PDF text boxes. Requires PyMuPDF.

ERC and DRC do not check the readability of net text. This supplemental
check is limited to intersecting PDF words and page boundaries.
"""
import argparse
from pathlib import Path

import fitz


def check(file):
    failures = []
    count = 0
    with fitz.open(file) as doc:
        for page in doc:
            words = sorted(page.get_text("words"), key=lambda w: w[0])
            count += len(words)
            for i, a in enumerate(words):
                left, top, right, bottom, text = a[:5]
                if not page.rect.contains(fitz.Rect(a[:4])):
                    failures.append((page.number + 1, text, "page edge", round(left), round(top)))
                for k in range(i + 1, len(words)):
                    b = words[k]
                    if b[0] >= right:
                        break
                    width = min(right, b[2]) - b[0]
                    height = min(bottom, b[3]) - max(top, b[1])
                    # Ignore ordinary font overhang and tiny descenders.
                    if width > .3 and height > max(1.15, .3 * min(bottom - top, b[3] - b[1])):
                        failures.append((page.number + 1, text, b[4], round(left), round(top)))
    if not count:
        raise ValueError("PDF 没有可核对的文本")
    return count, failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path, nargs="+")
    failed = False
    for file in parser.parse_args().pdf:
        count, failures = check(file)
        print(file, count, "words", len(failures), "intersections")
        for row in failures:
            print(*row)
        failed |= bool(failures)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
