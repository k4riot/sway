export class _TextRenderer {
    parser;
    strong({ text, tokens }) {
        return tokens ? this.parser.parseInline(tokens, this) : text;
    }
    em({ text, tokens }) {
        return tokens ? this.parser.parseInline(tokens, this) : text;
    }
    codespan({ text }) {
        return text;
    }
    del({ text, tokens }) {
        return tokens ? this.parser.parseInline(tokens, this) : text;
    }
    html({ text }) {
        return text;
    }
    text({ text }) {
        return text;
    }
    link({ text, tokens }) {
        return tokens ? this.parser.parseInline(tokens, this) : text;
    }
    image({ text, tokens }) {
        return tokens ? this.parser.parseInline(tokens, this) : text;
    }
    br() {
        return '\n';
    }
    checkbox({ raw }) {
        return raw;
    }
}
