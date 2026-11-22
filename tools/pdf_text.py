# -*- coding: utf-8 -*-
"""Extract text from PDF (path argv[1]); optional keyword filter argv[2]."""
import sys
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
import fitz

doc = fitz.open(sys.argv[1])
kw = sys.argv[2].lower() if len(sys.argv) > 2 else None
for i, page in enumerate(doc):
    text = page.get_text()
    if kw is None or kw in text.lower():
        print(f'===== PAGE {i+1} =====')
        print(text)
