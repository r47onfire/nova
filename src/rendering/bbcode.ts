export class StyledTextInfo {
    constructor(
        /** Map of character index -> tags active at that index */
        public styleMap: Record<
            number,
            [name: string, param: string | undefined][] | undefined
        >,
        /**
         * Individual characters (which may be more than one UTF-16 codepoint
         * apiece if there are foreign characters or emojis)
         */
        public chars: string[],
    ) {}
    get text() {
        return this.chars.join("");
    }
}

const segmenterCache = new Map<string, Intl.Segmenter>();
const runes = (text: string, locale?: string): string[] => {
    const key = locale ?? "default";
    let segmenter = segmenterCache.get(key);
    if (!segmenter) {
        segmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
        segmenterCache.set(key, segmenter);
    }
    return Array.from(segmenter.segment(text), (s) => s.segment);
};

export const parseBBCodeText = (
    text: string,
    locale?: string,
): StyledTextInfo => {
    text = text.normalize();
    const charStyleMap: Record<number, [string, string][]> = {};
    const chars: string[] = [];
    let renderText = "";
    const styleStack: [string, string][] = [];

    const emit = (ch: string) => {
        if (styleStack.length > 0)
            charStyleMap[chars.length] = styleStack.slice();
        renderText += ch;
        chars.push(ch);
    };

    const fmtRegex = /[\\[]/g;
    const tagRegex = /\[(\/)?(\w+?)(?:=(.+?))?\]/y;

    let i = 0;
    while (i < text.length) {
        if (text[i] === "\\") {
            if (text.length === i + 1)
                throw new Error("Styled text error: \\ at end of string");
            const escaped = runes(text.slice(i + 1), locale)[0]!;
            emit(escaped);
            i += 1 + escaped.length;
            continue;
        }
        if (text[i] === "[") {
            tagRegex.lastIndex = i;
            const execResult = tagRegex.exec(text);
            if (!execResult) {
                emit(text[i]!);
                i++;
                continue;
            }
            const [m, endSlash, tagName, tagParam] = execResult;
            if (endSlash !== undefined) {
                if (tagParam)
                    throw new Error(
                        `Styled text error: cannot use param in close tag [/${tagName}]`,
                    );
                if (styleStack.length === 0)
                    throw new Error(
                        `Styled text error: stray end tag [/${tagName}]`,
                    );
                const [expected] = styleStack.pop()!;
                if (expected !== tagName)
                    throw new Error(
                        `Styled text error: mismatched tags. Expected [/${expected}], got [/${tagName}]`,
                    );
            } else {
                styleStack.push([tagName!, tagParam!]);
            }
            i += m!.length;
            continue;
        }
        fmtRegex.lastIndex = i;
        const match = fmtRegex.exec(text);
        const end = match ? match.index : text.length;
        for (const s of runes(text.slice(i, end), locale)) emit(s);
        i = end;
    }

    if (styleStack.length > 0)
        throw new Error(
            `Styled text error: unclosed tags ${styleStack.join(", ")}`,
        );

    return new StyledTextInfo(charStyleMap, chars);
};
