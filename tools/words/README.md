# Word lists for Word Sprint

`build.py` turns the SCOWL / ESDB English word database into
`public/solo/wordsprint/words.json`, which both the solo page and the race rooms
(`games/wordsprint.js`) read:

- **answers** (about 1,750): base words (not plurals or other inflections) at SCOWL
  size 35 or less, backed by a word list other than the UK frequency count, spelled
  the same in US, UK and Canadian English, not names, places or abbreviations, and
  not in the script's `BLOCK` list (slurs and crude words).
- **guesses** (about 8,200): every plain five-letter word at size 80 or less in US,
  UK or Canadian spelling, plus all answers. Australia-only words are left out.

Each list is the words run together (5 letters each) to keep the file small.

## Run

The source file is 14 MB and is not kept in the repo. Fetch it from the
[en-wl/wordlist](https://github.com/en-wl/wordlist) repository (branch `v2`), then:

    curl -sSfLO https://raw.githubusercontent.com/en-wl/wordlist/v2/data/scowl-pre.txt
    python3 build.py scowl-pre.txt

No packages needed. The daily word follows a fixed shuffle of the answer list
(`seededOrder` in `public/wordsprint/core.js`), so **rebuilding with a different
answer list changes which word every future day gets**; do it rarely.

## Licence

SCOWL / ESDB is Copyright 2000-2026 by Kevin Atkinson and free to use, copy, modify
and distribute with its notice: see [COPYRIGHT-SCOWL](COPYRIGHT-SCOWL). The lists
stay within its plain terms (no Australian dictionary, nothing larger than size 80).
