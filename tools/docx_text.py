# -*- coding: utf-8 -*-
"""Extract paragraph text from a .docx (pass path as argv[1]); optional keyword filter argv[2]."""
import sys, re, zipfile
sys.stdout.reconfigure(encoding='utf-8', errors='replace')

def main(path, keyword=None):
    with zipfile.ZipFile(path) as z:
        xml = z.read('word/document.xml').decode('utf-8')
    # paragraph-level split
    paras = re.split(r'</w:p>', xml)
    out = []
    for p in paras:
        texts = re.findall(r'<w:t[^>]*>([^<]*)</w:t>', p)
        line = ''.join(texts).strip()
        if line:
            out.append(line)
    for line in out:
        if keyword is None or keyword.lower() in line.lower():
            print(line)

if __name__ == '__main__':
    kw = sys.argv[2] if len(sys.argv) > 2 else None
    main(sys.argv[1], kw)
