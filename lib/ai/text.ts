// Text helpers for AI drafts (pure — unit-tested).

/** "1. Foo", "- Foo", "* “Foo”" → "foo" — used to check that applied values come from the approved text. */
export const normLine = (s: string) =>
  s
    .trim()
    .replace(/^(\d+[.)]|[-*•])\s+/, "")
    .replace(/\*\*/g, "")
    .replace(/^["“']|["”']$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A list line as it should be used: "1. **“Foo”**" → "Foo" (keeps the approved wording and case). */
export const cleanItem = (s: string) =>
  s
    .trim()
    .replace(/^(\d+[.)]|[-*•])\s+/, "")
    .replace(/\*\*/g, "")
    .trim()
    .replace(/^["“]|["”]$/g, "")
    .trim();

/** Variants separated by a line containing only "---" (e.g. alternative captions). */
export const splitVariants = (s: string) => s.split(/\r?\n\s*-{3,}\s*\r?\n/).map((x) => x.trim()).filter(Boolean);

/** List items ("1. …", "- …") from a draft, for pick-and-apply UIs. */
export const listItems = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(\d+[.)]|[-*•])\s+\S/.test(l))
    .map((l) => l.replace(/^(\d+[.)]|[-*•])\s+/, "").replace(/^["“]|["”]$/g, "").replace(/\*\*/g, "").trim());
