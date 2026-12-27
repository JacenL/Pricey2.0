"""Makes the name fingerprints of the items in a bulk add file.

Usage: python scripts/fingerprint-names.py in.json out.json path/to/open_clip_model.safetensors

The text half of the model on the phone, PE-Core-S-16-384, run with open_clip. Nothing is downloaded.
Each item gets `words` (what a photo can show; without them its maker, model and category) and
`nameFingerprint`, 512 numbers. Numbers that already fit the words are kept as they are, and numbers
left over from other words are replaced. Nothing else changes. If any item cannot be done, nothing is written.
"""
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import unicodedata

WEIGHTS_SHA256 = "440da04ea6f08f5ce07b2e7118735660c7a71f981bdf3edde8e8b15f28d660b0"
MODEL = "PE-Core-S-16-384"
# The mean of these two is what the matching rule was measured with (docs/decisions/0006).
SENTENCES = ("this is a photo of a {}.", "{}")
# What the model gave for this line before. A different answer means different numbers for every name.
FIXED_LINE = "HyperX Cloud III, black wired over-ear gaming headset"
FIXED_NUMBERS = [-0.00409, -0.004371, -0.045324, -0.007309, 0.075003, -0.034458, 0.01201, 0.010977]
# The categories of src/catalogue/types.ts, in plain words.
CATEGORIES = {
    "phone": "phone", "laptop": "laptop", "tablet": "tablet", "keyboard": "keyboard", "headphones": "headphones",
    "console": "game console", "camera": "camera", "watch": "watch", "sneaker": "sneaker", "car": "car", "other": "product",
}
# What counts as a space in JavaScript, which reads these names later.
SPACES = "\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


class Refused(Exception):
    pass


def cosine(a, b):
    lengths = math.hypot(*a) * math.hypot(*b)
    return sum(x * y for x, y in zip(a, b)) / lengths if lengths else 0.0


def tidy(name):
    """The spelling that is saved, as `tidy` in src/catalogue/names.ts makes it."""
    name = unicodedata.normalize("NFKC", re.sub("[™®©]", "", name))
    name = re.sub("[‘’]", "'", re.sub("[‐-―−]", "-", name))
    return re.sub(" ?([,:])(?= )", r"\1", re.sub(f"[{SPACES}]+", " ", name)).strip(" ")


def words_of(item):
    if "words" in item:
        words = item["words"]
        if not isinstance(words, str) or not words.strip():
            raise Refused("words must be a line of text")
        return words
    maker, model, category = item.get("maker"), item.get("model"), item.get("category")
    if not all(isinstance(value, str) for value in (maker, model, category)) or category not in CATEGORIES:
        raise Refused("needs words, or a maker, a model and a known category")
    return f"{tidy(maker)} {tidy(model)}, {CATEGORIES[category]}"


def is_numbers(value):
    return (isinstance(value, list) and len(value) == 512
            and all(type(number) in (int, float) and abs(number) <= 1e6 for number in value))  # also not a number too large to count with


def load_model(path):
    digest = hashlib.sha256()
    try:
        with open(path, "rb") as weights:
            for block in iter(lambda: weights.read(1 << 20), b""):
                digest.update(block)
    except OSError:
        raise SystemExit("The weights cannot be read. Nothing was written.") from None
    if digest.hexdigest() != WEIGHTS_SHA256:
        raise SystemExit("These are not the expected weights: their SHA-256 differs. Nothing was written.")

    os.environ["HF_HUB_OFFLINE"] = "1"  # before the import, which reads it
    import open_clip
    import torch

    model, _, _ = open_clip.create_model_and_transforms(MODEL, pretrained=path)
    model.eval()
    tokenizer = open_clip.get_tokenizer(MODEL)

    def pieces(line):
        """How much of the model's 32 the longer sentence needs, start and end included. Counted with room to spare, because the tokenizer cuts off in silence."""
        return int((tokenizer([SENTENCES[0].format(line)], context_length=1000)[0] != 0).sum())

    def fingerprint(line):
        with torch.inference_mode():
            each = model.encode_text(tokenizer([sentence.format(line) for sentence in SENTENCES]))
            mean = torch.nn.functional.normalize(each, dim=-1).mean(dim=0)
            return torch.nn.functional.normalize(mean, dim=0).tolist()

    return pieces, fingerprint, tokenizer.context_length


def main(source, target, weights):
    # What was typed may hold anything, so no message repeats it.
    try:
        with open(source, encoding="utf-8") as file:
            items = json.load(file)
    except OSError:
        raise SystemExit("The items file cannot be read. Nothing was written.") from None
    except ValueError:
        raise SystemExit("The items file is not valid JSON. Nothing was written.") from None
    if not isinstance(items, list):
        raise SystemExit("The file must hold a list of items. Nothing was written.")

    pieces, fingerprint, most = load_model(weights)
    first = fingerprint(FIXED_LINE)[: len(FIXED_NUMBERS)]
    if cosine(first, FIXED_NUMBERS) < 0.999:
        raise SystemExit(f"The model does not give what it gave before (first numbers now: {first}). Nothing was written.")

    problems, made, kept = [], 0, 0
    for index, item in enumerate(items):
        name = f"Item {index + 1}"
        try:
            if not isinstance(item, dict):
                raise Refused("is not an item")
            words = words_of(item)
            needed = pieces(words)
            if needed > most:
                raise Refused(f"the line is too long: it needs {needed} of the model's {most} pieces of text. Write shorter words")
            # Also for an item that has numbers: only this shows that they still fit its words (tasks/T-022.md).
            numbers = fingerprint(words)
            saved = item.get("nameFingerprint")
            item["words"] = words
            # The model's numbers have length 1. The cosine alone does not see another length.
            if is_numbers(saved) and abs(math.hypot(*saved) - 1) < 0.01 and cosine(saved, numbers) >= 0.999:
                kept += 1
            else:
                item["nameFingerprint"] = numbers
                made += 1
        except Refused as reason:
            problems.append(f"{name}: {reason}.")
    if problems:
        raise SystemExit("\n".join([*problems, "Nothing was written."]))

    folder = os.path.dirname(os.path.abspath(target))
    unfinished = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=folder, delete=False) as file:
            unfinished = file.name
            json.dump(items, file, ensure_ascii=False, indent=2)
            file.write("\n")
        os.replace(unfinished, target)  # never a half-written file, also when in and out are the same
    except BaseException as error:
        if unfinished and os.path.exists(unfinished):
            os.unlink(unfinished)
        if isinstance(error, OSError):
            raise SystemExit("The new file cannot be written there. Nothing was written.") from None
        raise
    print(f"{made} made, {kept} already there. Written.")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: python scripts/fingerprint-names.py in.json out.json path/to/open_clip_model.safetensors")
    main(*sys.argv[1:])
