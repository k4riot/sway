import { _Tokenizer } from './Tokenizer.js';
import { _defaults } from './defaults.js';
import { other, block, inline } from './rules.js';
import { beginEmStrongDelCloserScan, cachedLastPossibleDelCloserIndex, cachedLastPossibleEmStrongCloserIndex, endEmStrongDelCloserScan, normalizeLabel } from './helpers.js';
export class _Lexer {
    tokens;
    options;
    state;
    inlineQueue;
    tokenizer;
    constructor(options){
        this.tokens = [];
        this.tokens.links = Object.create(null);
        this.options = options || _defaults;
        this.options.tokenizer = this.options.tokenizer || new _Tokenizer();
        this.tokenizer = this.options.tokenizer;
        this.tokenizer.options = this.options;
        this.tokenizer.lexer = this;
        this.inlineQueue = [];
        this.state = {
            inLink: false,
            inRawBlock: false,
            linkEmitted: false,
            linkParenPossible: true,
            top: true,
            inBlockquote: false
        };
        const rules = {
            other,
            block: block.normal,
            inline: inline.normal
        };
        if (this.options.pedantic) {
            rules.block = block.pedantic;
            rules.inline = inline.pedantic;
        } else if (this.options.gfm) {
            rules.block = block.gfm;
            if (this.options.breaks) {
                rules.inline = inline.breaks;
            } else {
                rules.inline = inline.gfm;
            }
        }
        this.tokenizer.rules = rules;
    }
    static get rules() {
        return {
            block,
            inline
        };
    }
    static lex(src, options) {
        const lexer = new _Lexer(options);
        return lexer.lex(src);
    }
    static lexInline(src, options) {
        const lexer = new _Lexer(options);
        if (src.includes('\r')) {
            src = src.replace(other.carriageReturn, '\n');
        }
        return lexer.inlineTokens(src);
    }
    lex(src) {
        src = src.replace(other.carriageReturn, '\n');
        this.blockTokens(src, this.tokens);
        for(let i = 0; i < this.inlineQueue.length; i++){
            const next = this.inlineQueue[i];
            this.state.inRawBlock = false;
            this.inlineTokens(next.src, next.tokens);
        }
        this.inlineQueue = [];
        return this.tokens;
    }
    blockTokens(src, tokens = [], lastParagraphClipped = false) {
        this.tokenizer.lexer = this;
        const outerLastToken = this.state.lastToken;
        if (this.options.pedantic) {
            src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
        }
        let srcLength = Infinity;
        let lastParagraph;
        const mergeAdjacentParagraphs = this.options.gfm && !this.options.pedantic && this.tokenizer.paragraph === _Tokenizer.prototype.paragraph;
        while(src){
            if (src.length < srcLength) {
                srcLength = src.length;
            } else {
                this.infiniteLoopError(src.charCodeAt(0));
                break;
            }
            this.state.lastToken = tokens.at(-1);
            let token;
            if (this.options.extensions?.block?.some((extTokenizer)=>{
                if (token = extTokenizer.call({
                    lexer: this
                }, src, tokens)) {
                    src = src.substring(token.raw.length);
                    tokens.push(token);
                    return true;
                }
                return false;
            })) {
                continue;
            }
            if (token = this.tokenizer.space(src)) {
                src = src.substring(token.raw.length);
                const lastToken = tokens.at(-1);
                if (token.raw.length === 1 && lastToken !== undefined) {
                    lastToken.raw += '\n';
                } else {
                    tokens.push(token);
                }
                continue;
            }
            if (token = this.tokenizer.code(src)) {
                src = src.substring(token.raw.length);
                const lastToken = tokens.at(-1);
                if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
                    lastToken.raw += (lastToken.raw.endsWith('\n') ? '' : '\n') + token.raw;
                    lastToken.text += '\n' + token.text;
                    this.inlineQueue.at(-1).src = lastToken.text;
                } else {
                    tokens.push(token);
                }
                continue;
            }
            if (token = this.tokenizer.fences(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.heading(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.hr(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.blockquote(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.list(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.html(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.def(src)) {
                src = src.substring(token.raw.length);
                const lastToken = tokens.at(-1);
                if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
                    lastToken.raw += (lastToken.raw.endsWith('\n') ? '' : '\n') + token.raw;
                    lastToken.text += '\n' + token.raw;
                    this.inlineQueue.at(-1).src = lastToken.text;
                } else {
                    if (!this.tokens.links[token.tag]) {
                        this.tokens.links[token.tag] = {
                            href: token.href,
                            title: token.title
                        };
                    }
                    tokens.push(token);
                }
                continue;
            }
            if (token = this.tokenizer.table(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.lheading(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            let cutSrc = src;
            if (this.options.extensions?.startBlock) {
                let startIndex = Infinity;
                const tempSrc = src.slice(1);
                let tempStart;
                this.options.extensions.startBlock.forEach((getStartIndex)=>{
                    tempStart = getStartIndex.call({
                        lexer: this
                    }, tempSrc);
                    if (typeof tempStart === 'number' && tempStart >= 0) {
                        startIndex = Math.min(startIndex, tempStart);
                    }
                });
                if (startIndex < Infinity && startIndex >= 0) {
                    cutSrc = src.substring(0, startIndex + 1);
                }
            }
            if (this.state.top && (token = this.tokenizer.paragraph(cutSrc))) {
                const lastToken = tokens.at(-1);
                if ((lastParagraphClipped || lastToken === lastParagraph && mergeAdjacentParagraphs) && lastToken?.type === 'paragraph') {
                    lastToken.raw += (lastToken.raw.endsWith('\n') ? '' : '\n') + token.raw;
                    lastToken.text += '\n' + token.text;
                    this.inlineQueue.pop();
                    this.inlineQueue.at(-1).src = lastToken.text;
                    lastParagraph = lastToken;
                } else {
                    tokens.push(token);
                    lastParagraph = token;
                }
                lastParagraphClipped = cutSrc.length !== src.length;
                src = src.substring(token.raw.length);
                continue;
            }
            if (token = this.tokenizer.text(src)) {
                src = src.substring(token.raw.length);
                const lastToken = tokens.at(-1);
                if (lastToken?.type === 'text') {
                    lastToken.raw += (lastToken.raw.endsWith('\n') ? '' : '\n') + token.raw;
                    lastToken.text += '\n' + token.text;
                    this.inlineQueue.pop();
                    this.inlineQueue.at(-1).src = lastToken.text;
                } else {
                    tokens.push(token);
                }
                continue;
            }
            if (src) {
                this.infiniteLoopError(src.charCodeAt(0));
                break;
            }
        }
        this.state.top = true;
        this.state.lastToken = outerLastToken;
        return tokens;
    }
    inline(src, tokens = []) {
        this.inlineQueue.push({
            src,
            tokens
        });
        return tokens;
    }
    linkInText(text) {
        if (!text.includes('[')) {
            return false;
        }
        const linkRule = this.tokenizer.rules.inline.link;
        for (const match of text.matchAll(this.tokenizer.rules.inline.blockSkip)){
            if (linkRule.test(match[0]) && text.charAt(match.index - 1) !== '!') {
                return true;
            }
        }
        for (const match of text.matchAll(this.tokenizer.rules.inline.reflinkSearch)){
            const match0 = match[0];
            const refStart = match0.lastIndexOf('[');
            if (match0.charAt(0) === '!' || !Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1), this.options.pedantic))) {
                continue;
            }
            if (refStart > 1 && this.linkInText(match0.slice(1, refStart - 1))) {
                continue;
            }
            return true;
        }
        return false;
    }
    inlineTokens(src, tokens = []) {
        this.tokenizer.lexer = this;
        const prevLinkParenPossible = this.state.linkParenPossible;
        this.state.linkParenPossible = src.includes(')');
        try {
            return this.#inlineTokensInner(src, tokens);
        } finally{
            this.state.linkParenPossible = prevLinkParenPossible;
        }
    }
    #inlineTokensInner(src, tokens) {
        const hasDelimiter = src.includes('*') || src.includes('_') || src.includes('~');
        const maskedSrc = hasDelimiter || this.options.hooks?.emStrongMask || this.tokenizer.emStrong !== _Tokenizer.prototype.emStrong || this.tokenizer.del !== _Tokenizer.prototype.del ? this.#maskSrc(src) : src;
        if (!hasDelimiter) {
            return this.#tokenizeInlines(src, maskedSrc, tokens);
        }
        beginEmStrongDelCloserScan(this.tokenizer, maskedSrc);
        try {
            return this.#tokenizeInlines(src, maskedSrc, tokens);
        } finally{
            endEmStrongDelCloserScan(this.tokenizer);
        }
    }
    #tokenizeInlines(src, maskedSrc, tokens) {
        let keepPrevChar = false;
        let prevChar = '';
        let srcLength = Infinity;
        while(src){
            if (src.length < srcLength) {
                srcLength = src.length;
            } else {
                this.infiniteLoopError(src.charCodeAt(0));
                break;
            }
            if (!keepPrevChar) {
                prevChar = '';
            }
            keepPrevChar = false;
            let token;
            if (this.options.extensions?.inline?.some((extTokenizer)=>{
                if (token = extTokenizer.call({
                    lexer: this
                }, src, tokens)) {
                    src = src.substring(token.raw.length);
                    tokens.push(token);
                    return true;
                }
                return false;
            })) {
                continue;
            }
            if (token = this.tokenizer.escape(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.tag(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.link(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.reflink(src, this.tokens.links)) {
                src = src.substring(token.raw.length);
                const lastToken = tokens.at(-1);
                if (token.type === 'text' && lastToken?.type === 'text') {
                    lastToken.raw += token.raw;
                    lastToken.text += token.text;
                } else {
                    tokens.push(token);
                }
                continue;
            }
            const firstChar = src[0];
            if (firstChar === '*' || firstChar === '_') {
                const pos = maskedSrc.length - src.length;
                const lastCloser = cachedLastPossibleEmStrongCloserIndex(this.tokenizer, maskedSrc, firstChar);
                if (lastCloser <= pos) {
                    let runEnd = 1;
                    while(runEnd < src.length && src.charCodeAt(runEnd) === firstChar.charCodeAt(0))runEnd++;
                    const raw = src.substring(0, runEnd);
                    const lastToken = tokens.at(-1);
                    if (lastToken?.type === 'text' && !lastToken.escaped) {
                        lastToken.raw += raw;
                        lastToken.text += raw;
                    } else {
                        tokens.push({
                            type: 'text',
                            raw,
                            text: raw,
                            escaped: false
                        });
                    }
                    src = src.substring(runEnd);
                    prevChar = firstChar;
                    keepPrevChar = true;
                    continue;
                }
            } else if (firstChar === '~') {
                const pos = maskedSrc.length - src.length;
                const lastCloser = cachedLastPossibleDelCloserIndex(this.tokenizer, maskedSrc);
                if (lastCloser <= pos) {
                    let runEnd = 1;
                    while(runEnd < src.length && src.charCodeAt(runEnd) === 126)runEnd++;
                    const raw = src.substring(0, runEnd);
                    const lastToken = tokens.at(-1);
                    if (lastToken?.type === 'text' && !lastToken.escaped) {
                        lastToken.raw += raw;
                        lastToken.text += raw;
                    } else {
                        tokens.push({
                            type: 'text',
                            raw,
                            text: raw,
                            escaped: false
                        });
                    }
                    src = src.substring(runEnd);
                    prevChar = firstChar;
                    keepPrevChar = true;
                    continue;
                }
            }
            if (token = this.tokenizer.emStrong(src, maskedSrc, prevChar)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.codespan(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.br(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.del(src, maskedSrc, prevChar)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (token = this.tokenizer.autolink(src)) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            if (!this.state.inLink && (token = this.tokenizer.url(src))) {
                src = src.substring(token.raw.length);
                tokens.push(token);
                continue;
            }
            let cutSrc = src;
            if (this.options.extensions?.startInline) {
                let startIndex = Infinity;
                const tempSrc = src.slice(1);
                let tempStart;
                this.options.extensions.startInline.forEach((getStartIndex)=>{
                    tempStart = getStartIndex.call({
                        lexer: this
                    }, tempSrc);
                    if (typeof tempStart === 'number' && tempStart >= 0) {
                        startIndex = Math.min(startIndex, tempStart);
                    }
                });
                if (startIndex < Infinity && startIndex >= 0) {
                    cutSrc = src.substring(0, startIndex + 1);
                }
            }
            if (token = this.tokenizer.inlineText(cutSrc)) {
                src = src.substring(token.raw.length);
                if (token.raw.slice(-1) !== '_') {
                    prevChar = token.raw.slice(-1);
                }
                keepPrevChar = true;
                const lastToken = tokens.at(-1);
                if (lastToken?.type === 'text') {
                    lastToken.raw += token.raw;
                    lastToken.text += token.text;
                } else {
                    tokens.push(token);
                }
                continue;
            }
            if (src) {
                this.infiniteLoopError(src.charCodeAt(0));
                break;
            }
        }
        return tokens;
    }
    #maskBlocks(src) {
        const { blockSkip, tag, autolink } = this.tokenizer.rules.inline;
        let masked = '';
        let last = 0;
        let match;
        blockSkip.lastIndex = 0;
        while(match = blockSkip.exec(src)){
            const start = match.index + (match[2] ? match[2].length : 0);
            let end = match.index + match[0].length;
            if (src.charAt(start) === '<') {
                const rest = src.slice(start);
                const html = tag.exec(rest) || autolink.exec(rest);
                if (!html) {
                    blockSkip.lastIndex = start + 1;
                    continue;
                }
                end = start + html[0].length;
                blockSkip.lastIndex = end;
            }
            masked += src.slice(last, start) + '[' + 'a'.repeat(end - start - 2) + ']';
            last = end;
        }
        return masked + src.slice(last);
    }
    #maskSrc(src) {
        let maskedSrc = src;
        if (this.tokens.links && src.includes('[')) {
            const reflinkSearch = this.tokenizer.rules.inline.reflinkSearch;
            const maskReflink = (match0)=>{
                const refStart = match0.lastIndexOf('[');
                if (!Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1), this.options.pedantic))) {
                    return match0;
                }
                if (refStart > 1 && match0.charAt(0) !== '!') {
                    const text = match0.slice(1, refStart - 1);
                    if (this.linkInText(text)) {
                        return '[' + text.replace(reflinkSearch, maskReflink) + '][' + 'a'.repeat(match0.length - refStart - 2) + ']';
                    }
                }
                return '[' + 'a'.repeat(match0.length - 2) + ']';
            };
            maskedSrc = maskedSrc.replace(reflinkSearch, maskReflink);
        }
        maskedSrc = maskedSrc.replace(this.tokenizer.rules.inline.anyPunctuationOutsideCode, (match0, code, punct)=>{
            if (punct) {
                return '+'.repeat(match0.length);
            }
            if (code) {
                return code + match0.slice(code.length, -code.length).replace(/`/g, '+') + code;
            }
            return match0;
        });
        maskedSrc = this.#maskBlocks(maskedSrc);
        maskedSrc = this.options.hooks?.emStrongMask?.call({
            lexer: this
        }, maskedSrc) ?? maskedSrc;
        return maskedSrc;
    }
    infiniteLoopError(byte) {
        const errMsg = 'Infinite loop on byte: ' + byte;
        if (this.options.silent) {
            console.error(errMsg);
        } else {
            throw new Error(errMsg);
        }
    }
}
