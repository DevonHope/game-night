#!/usr/bin/env python3
"""Word lists for Word Sprint, from SCOWL / ESDB (see README.md and COPYRIGHT-SCOWL).

    python3 build.py path/to/scowl-pre.txt

writes ../../public/solo/wordsprint/words.json:
    {"answers": "<5-letter words run together>", "guesses": "<same>", "source": "..."}

answers: base words (no inflections) at SCOWL size 35 or less (common words), spelled the
same in every English, not names, places or abbreviations, minus BLOCK.
guesses: every plain 5-letter word at size 80 or less in US, UK or Canadian spelling,
plus all answers. Both sorted; the game picks answers by date or at random.
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "public", "solo", "wordsprint", "words.json")
ANSWER_MAX = 35
GUESS_MAX = 80  # above 80 the UKACD terms apply; we stay at or under it
WORD = re.compile(r"^[a-z]{5}$")
PLAIN_POS = {"n", "v", "aj", "av", "pn", "pp", "c", "i", "m", "a"}  # not names, places, abbreviations

# Never a hidden word: slurs, crude or sexual words, and a few that read badly as the word to
# find. They still count as guesses when they are in the dictionary.
BLOCK = set("""
bimbo bitch boobs booby booty chink dildo enema faggy fagot fatso gooks grope gypsy horny
hussy idiot kinky lynch moron nazis negro nigga pansy penis pervy peter porno prick pubes
pussy queer semen sissy slave sluts spank sperm spics spunk titty twats whore
""".split())


def groups(text):
    """The size groups before the first colon, like "35 AU [extra] 70 [moby] 80 [enable]".
    -> (smallest size outside Australia-only groups, smallest size backed by a word list
    other than the UK frequency count), None/99 when there is none."""
    size, common, cur = None, 99, None
    def close(g):
        nonlocal size, common
        if not g or g["region"] == "AU":
            return
        size = g["n"] if size is None else min(size, g["n"])
        if g["region"] in (None, "US") and g["src"] - {"", "ukfreq"}:
            common = min(common, g["n"])
    for tok in re.findall(r"\[[^\]]*\]|\S+", text):
        if tok.isdigit():
            close(cur)
            cur = {"n": int(tok), "region": None, "src": set()}
        elif tok.startswith("["):
            if cur:
                cur["src"].add(tok[1:-1])
        elif cur and re.fullmatch(r"[A-Z]{2,3}", tok):
            cur["region"] = tok
    close(cur)
    return size, common


def parse(path):
    """-> {word: (min size, min common size as a base word (99 if never), spelling codes or None for all, plain)}"""
    words = {}
    lemma = None
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.split(" #")[0].rstrip("\n")
            if not line:
                lemma = None  # a blank line ends the block a "-" can refer back to
                continue
            if line.startswith("#"):
                continue
            parts = line.split(": ")
            if len(parts) < 2:
                continue
            size, common = groups(parts[0])
            if size is None:
                continue
            rest = parts[1:]
            codes = None
            if re.fullmatch(r"[A-Z][a-zA-Z]*( [A-Z][a-zA-Z]*)*", rest[0]):
                codes = set(rest[0].split())
                rest = rest[1:]
            if not rest:
                continue
            m = re.fullmatch(r"(\S.*?)(?: <([^>]*)>)?", rest[0])
            if not m:
                continue
            head, tag = m.group(1), m.group(2) or ""
            if head != "-":
                lemma = head
            elif lemma is None:
                continue  # "-" with no word earlier in its block
            pos = tag.split("/")[0]
            plain = pos in PLAIN_POS and "/" not in tag
            forms = [(lemma, True)]
            if len(rest) > 1:
                for x in ": ".join(rest[1:]).split(","):
                    x = x.strip().rstrip("-~+*!")
                    if x and x != "-":
                        forms.append((x, False))
            for w, is_base in forms:
                if not WORD.match(w or ""):
                    continue
                base = is_base and plain
                s0, bs0, c0, p0 = words.get(w, (99, 99, codes, False))
                allc = None if (c0 is None or codes is None) else (c0 | codes)
                words[w] = (min(s0, size), min(bs0, common) if base else bs0, allc, p0 or plain)
    return words


def spelled_here(codes, everywhere):
    if codes is None:
        return True
    if everywhere:
        return False
    return any(c[0] in "ABZC" for c in codes)


def main():
    src = sys.argv[1]
    words = parse(src)
    guesses = sorted(w for w, (size, base_size, codes, plain) in words.items()
                     if size <= GUESS_MAX and plain and spelled_here(codes, False))
    answers = sorted(w for w, (size, base_size, codes, plain) in words.items()
                     if base_size <= ANSWER_MAX and spelled_here(codes, True) and w not in BLOCK)
    guesses = sorted(set(guesses) | set(answers))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"answers": "".join(answers), "guesses": "".join(guesses),
                   "source": "SCOWL/ESDB word lists, Copyright 2000-2026 by Kevin Atkinson (see tools/words/COPYRIGHT-SCOWL)"},
                  f, separators=(",", ":"))
        f.write("\n")
    print(f"{len(answers)} answers, {len(guesses)} guesses -> {os.path.relpath(OUT)}")


if __name__ == "__main__":
    main()
