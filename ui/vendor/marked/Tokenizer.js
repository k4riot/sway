import { _defaults } from './defaults.js';
import { rtrim, splitCells, findClosingBracket, expandTabs, expandBlockquoteTabs, normalizeLabel, decodeNumericCharacterReferences, trimTrailingBlankLines, cachedLastPossibleEmStrongCloserIndex, cachedLastPossibleDelCloserIndex } from './helpers.js';
function unescapeLinkLabel(label, rules) {
    let result = '';
    for(let i = 0; i < label.length; i++){
        if (label[i] === '`') {
            const code = rules.inline.code.exec(label.slice(i));
            if (code) {
                result += code[0];
                i += code[0].length - 1;
                continue;
            }
        }
        if (label[i] === '\\' && (label[i + 1] === '[' || label[i + 1] === ']')) {
            result += label[i + 1];
            i++;
            continue;
        }
        result += label[i];
    }
    return result;
}
function outputLink(cap, link, raw, lexer, rules) {
    const href = link.href;
    const title = link.title || null;
    const text = unescapeLinkLabel(cap[1], rules);
    const isImage = cap[0].charAt(0) === '!';
    const outerInLink = lexer.state.inLink;
    const outerLinkEmitted = lexer.state.linkEmitted;
    const outerInRawBlock = lexer.state.inRawBlock;
    lexer.state.inLink = true;
    lexer.state.linkEmitted = false;
    const tokens = lexer.inlineTokens(text);
    const textHasLink = lexer.state.linkEmitted;
    lexer.state.linkEmitted = outerLinkEmitted;
    lexer.state.inLink = outerInLink;
    if (!isImage) {
        if (textHasLink) {
            lexer.state.inRawBlock = outerInRawBlock;
            return;
        }
        lexer.state.linkEmitted = true;
    }
    return {
        type: isImage ? 'image' : 'link',
        raw,
        href,
        title,
        text,
        tokens
    };
}
function indentCodeCompensation(raw, text, rules, canExpandTabs) {
    const matchIndentToCode = raw.match(rules.other.indentCodeCompensation);
    if (matchIndentToCode === null) {
        return text;
    }
    const indent = matchIndentToCode[1].length;
    return text.split('\n').map((node)=>{
        const matchIndentInNode = node.match(rules.other.beginningSpace);
        if (matchIndentInNode === null) {
            return node;
        }
        const [indentInNode] = matchIndentInNode;
        const tab = indentInNode.indexOf('\t');
        if (tab !== -1 && tab < indent) {
            if (canExpandTabs) {
                return ' '.repeat(4 - indent) + node.slice(tab + 1);
            }
            if (raw[indent] === '~') {
                return node;
            }
        }
        return node.slice(Math.min(indentInNode.length, indent));
    }).join('\n');
}
function isLabelEndInsideToken(src, label, labelStart, rules) {
    if (!label.includes('<')) {
        return false;
    }
    for(let i = 0; i < label.length; i++){
        if (label[i] === '\\') {
            i++;
            continue;
        }
        if (label[i] === '`') {
            const code = rules.inline.code.exec(label.slice(i));
            if (code) {
                i += code[0].length - 1;
                continue;
            }
        }
        if (label[i] !== '<') {
            continue;
        }
        const tokenSrc = src.slice(labelStart + i);
        const token = rules.inline.tag.exec(tokenSrc) || rules.inline.autolink.exec(tokenSrc);
        if (!token) {
            continue;
        }
        if (token[0].length > label.length - i) {
            return true;
        }
        i += token[0].length - 1;
    }
    return false;
}
export class _Tokenizer {
    options;
    rules;
    lexer;
    constructor(options){
        this.options = options || _defaults;
    }
    space(src) {
        const cap = this.rules.block.newline.exec(src);
        if (cap && cap[0].length > 0) {
            return {
                type: 'space',
                raw: cap[0]
            };
        }
    }
    code(src) {
        const cap = this.rules.block.code.exec(src);
        if (cap) {
            const raw = this.options.pedantic ? cap[0] : trimTrailingBlankLines(cap[0]);
            const text = raw.replace(this.rules.other.codeRemoveIndent, '');
            return {
                type: 'code',
                raw,
                codeBlockStyle: 'indented',
                text
            };
        }
    }
    fences(src) {
        const cap = this.rules.block.fences.exec(src);
        if (cap) {
            const raw = cap[0];
            let text = indentCodeCompensation(raw, cap[3] || '', this.rules, this.lexer.state.top && !this.lexer.state.inBlockquote);
            if (cap[3] !== undefined && (text === '' || text.endsWith('\n'))) {
                text += '\n';
            }
            let lang = cap[2];
            if (lang) {
                let start = 0;
                let end = lang.length;
                while(start < end && (lang[start] === ' ' || lang[start] === '\t'))start++;
                while(end > start && (lang[end - 1] === ' ' || lang[end - 1] === '\t'))end--;
                lang = lang.slice(start, end).replace(this.rules.inline.anyPunctuation, '$1');
            }
            return {
                type: 'code',
                raw,
                lang,
                text
            };
        }
    }
    heading(src) {
        const cap = this.rules.block.heading.exec(src);
        if (cap) {
            let text = cap[2].trim();
            if (this.rules.other.endingHash.test(text)) {
                const trimmed = rtrim(text, '#');
                if (this.options.pedantic) {
                    text = trimmed.trim();
                } else if (!trimmed || this.rules.other.endingSpaceTabChar.test(trimmed)) {
                    text = trimmed.trim();
                }
            }
            return {
                type: 'heading',
                raw: rtrim(cap[0], '\n'),
                depth: cap[1].length,
                text,
                tokens: this.lexer.inline(text)
            };
        }
    }
    hr(src) {
        const cap = this.rules.block.hr.exec(src);
        if (cap) {
            return {
                type: 'hr',
                raw: rtrim(cap[0], '\n')
            };
        }
    }
    blockquote(src) {
        const cap = this.rules.block.blockquote.exec(src);
        if (cap) {
            let lines = rtrim(cap[0], '\n').split('\n');
            let raw = '';
            let text = '';
            const tokens = [];
            while(lines.length > 0){
                let inBlockquote = false;
                const currentLines = [];
                let i;
                for(i = 0; i < lines.length; i++){
                    if (this.rules.other.blockquoteStart.test(lines[i])) {
                        currentLines.push(lines[i]);
                        inBlockquote = true;
                    } else if (!inBlockquote) {
                        currentLines.push(lines[i]);
                    } else {
                        break;
                    }
                }
                lines = lines.slice(i);
                const currentRaw = currentLines.join('\n');
                const expandColumns = this.lexer.state.top && !this.lexer.state.inBlockquote && currentRaw.includes('\t');
                const currentText = (expandColumns ? expandBlockquoteTabs(currentLines) : currentRaw).replace(this.rules.other.blockquoteMarkerWhitespace, (_, marker, whitespace)=>{
                    if (whitespace.startsWith(' ')) {
                        return marker + ' ' + whitespace.slice(1);
                    }
                    return marker + expandTabs(whitespace, marker.length);
                }).replace(this.rules.other.blockquoteSetextReplace, '\n    $1').replace(this.rules.other.blockquoteSetextReplace2, '');
                raw = raw ? `${raw}\n${currentRaw}` : currentRaw;
                text = text ? `${text}\n${currentText}` : currentText;
                const top = this.lexer.state.top;
                const outerInBlockquote = this.lexer.state.inBlockquote;
                const outerLastToken = this.lexer.state.lastToken;
                this.lexer.state.top = true;
                this.lexer.state.inBlockquote = true;
                this.lexer.blockTokens(currentText, tokens, true);
                this.lexer.state.top = top;
                this.lexer.state.inBlockquote = outerInBlockquote;
                if (lines.length === 0) {
                    break;
                }
                const lastToken = tokens.at(-1);
                if (lastToken?.type === 'code' || lastToken?.type === 'heading' || lastToken?.type === 'hr' || lastToken?.type === 'html' || lastToken?.type === 'table') {
                    break;
                } else if (lastToken?.type === 'blockquote') {
                    const oldToken = lastToken;
                    const continuation = lines.join('\n');
                    const newText = oldToken.raw + '\n' + continuation.replace(this.rules.other.blockquoteSetextReplace2, '');
                    this.lexer.state.inBlockquote = true;
                    this.lexer.state.lastToken = tokens.at(-2);
                    const newToken = this.blockquote(newText);
                    this.lexer.state.inBlockquote = outerInBlockquote;
                    this.lexer.state.lastToken = outerLastToken;
                    tokens[tokens.length - 1] = newToken;
                    const leftover = newText.substring(newToken.raw.length).replace(/^\n/, '');
                    const leftoverCount = leftover ? leftover.split('\n').length : 0;
                    const consumed = leftoverCount ? lines.slice(0, -leftoverCount) : lines;
                    if (consumed.length > 0) {
                        raw = `${raw}\n${consumed.join('\n')}`;
                    }
                    text = text.substring(0, text.length - oldToken.text.length) + newToken.text;
                    lines = lines.slice(consumed.length);
                    if (lines.length > 0 && this.rules.other.blockquoteStart.test(lines[0])) {
                        continue;
                    }
                    break;
                } else if (lastToken?.type === 'list') {
                    const oldToken = lastToken;
                    const newText = oldToken.raw + '\n' + lines.join('\n');
                    this.lexer.state.inBlockquote = true;
                    this.lexer.state.lastToken = tokens.at(-2);
                    const newToken = this.list(newText);
                    this.lexer.state.top = top;
                    this.lexer.state.inBlockquote = outerInBlockquote;
                    this.lexer.state.lastToken = outerLastToken;
                    tokens[tokens.length - 1] = newToken;
                    const consumedCount = newToken.raw.length > oldToken.raw.length ? newText.slice(oldToken.raw.length + 1, newToken.raw.length).split('\n').length : 0;
                    if (consumedCount > 0) {
                        const consumed = lines.slice(0, consumedCount).join('\n');
                        raw = `${raw}\n${consumed}`;
                        text = `${text}\n${consumed}`;
                    }
                    lines = lines.slice(consumedCount);
                    if (lines.length > 0 && !this.rules.other.blockquoteStart.test(lines[0])) {
                        break;
                    }
                    continue;
                }
            }
            return {
                type: 'blockquote',
                raw,
                tokens,
                text
            };
        }
    }
    list(src) {
        let cap = this.rules.block.list.exec(src);
        if (cap) {
            if (!this.options.pedantic && this.lexer.state.lastToken?.type === 'text' && !this.rules.other.listInterruptsParagraph.test(src)) {
                return;
            }
            const listSrc = src;
            const taken = ()=>listSrc.length - src.length;
            let bull = cap[1].trim();
            const isordered = bull.length > 1;
            const list = {
                type: 'list',
                raw: '',
                ordered: isordered,
                start: isordered ? +bull.slice(0, -1) : '',
                loose: false,
                items: []
            };
            bull = isordered ? `\\d{1,9}\\${bull.slice(-1)}` : `\\${bull}`;
            if (this.options.pedantic) {
                bull = isordered ? bull : '[*+-]';
            }
            const itemRegex = this.rules.other.listItemRegex(bull);
            let endsWithBlankLine = false;
            while(src){
                let endEarly = false;
                let itemContents = '';
                if (!(cap = itemRegex.exec(src))) {
                    break;
                }
                if (this.rules.block.hr.test(src)) {
                    break;
                }
                const itemStart = taken();
                src = src.substring(cap[0].length);
                const firstLine = cap[2].split('\n', 1)[0];
                const bulletIndent = cap[1].length;
                let line = this.options.pedantic ? expandTabs(firstLine, bulletIndent) : firstLine.replace(this.rules.other.leadingSpaceTab, (whitespace)=>expandTabs(whitespace, bulletIndent));
                let nextLine = src.split('\n', 1)[0];
                let blankLine = !line.trim();
                let indent = 0;
                if (this.options.pedantic) {
                    indent = 2;
                    itemContents = line.trimStart();
                } else if (blankLine) {
                    indent = bulletIndent + 1;
                } else {
                    indent = line.search(this.rules.other.nonSpaceChar);
                    indent = indent > 4 ? 1 : indent;
                    itemContents = line.slice(indent);
                    line = itemContents;
                    indent += bulletIndent;
                }
                if (blankLine && this.rules.other.blankLine.test(nextLine)) {
                    src = src.substring(nextLine.length + 1);
                    endEarly = true;
                }
                if (!endEarly) {
                    const nextBulletRegex = this.rules.other.nextBulletRegex(indent);
                    const hrRegex = this.rules.other.hrRegex(indent);
                    const fencesBeginRegex = this.rules.other.fencesBeginRegex(indent);
                    const headingBeginRegex = this.options.pedantic ? this.rules.other.pedanticHeadingBeginRegex(indent) : this.rules.other.headingBeginRegex(indent);
                    const htmlBeginRegex = this.rules.other.htmlBeginRegex(indent);
                    const blockquoteBeginRegex = this.rules.other.blockquoteBeginRegex(indent);
                    let lineIsLazy = false;
                    while(src){
                        const rawLine = src.split('\n', 1)[0];
                        let nextLineWithoutTabs;
                        nextLine = rawLine;
                        if (this.options.pedantic) {
                            nextLine = nextLine.replace(this.rules.other.listReplaceNesting, '  ');
                            nextLineWithoutTabs = nextLine;
                        } else {
                            nextLineWithoutTabs = nextLine.replace(this.rules.other.leadingSpaceTab, (whitespace)=>expandTabs(whitespace));
                        }
                        if (fencesBeginRegex.test(nextLine)) {
                            break;
                        }
                        if (headingBeginRegex.test(nextLine)) {
                            break;
                        }
                        if (htmlBeginRegex.test(nextLine)) {
                            break;
                        }
                        if (blockquoteBeginRegex.test(nextLine)) {
                            break;
                        }
                        if (nextBulletRegex.test(nextLine)) {
                            break;
                        }
                        if (hrRegex.test(nextLine)) {
                            break;
                        }
                        if (nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= indent || !nextLine.trim()) {
                            itemContents += '\n' + nextLineWithoutTabs.slice(indent);
                            lineIsLazy = false;
                        } else {
                            if (blankLine) {
                                break;
                            }
                            let lastBlock = line;
                            if (!this.options.pedantic && !itemContents.includes('\n') && !line.includes('\t')) {
                                let marker;
                                while(!hrRegex.test(lastBlock) && (marker = this.rules.other.nestedBlockMarker.exec(lastBlock))){
                                    lastBlock = lastBlock.slice(marker[0].length);
                                }
                                if (!lastBlock.trim()) {
                                    break;
                                }
                            }
                            if (lastBlock.replace(this.rules.other.tabCharGlobal, '    ').search(this.rules.other.nonSpaceChar) >= 4) {
                                break;
                            }
                            if (fencesBeginRegex.test(lastBlock)) {
                                break;
                            }
                            if (headingBeginRegex.test(lastBlock)) {
                                break;
                            }
                            if (htmlBeginRegex.test(lastBlock)) {
                                break;
                            }
                            if (hrRegex.test(lastBlock)) {
                                break;
                            }
                            if (!this.options.pedantic && !lineIsLazy) {
                                const lastBlockLine = line.replace(this.rules.other.nestedContainerMarkers, '');
                                if (this.rules.block.fences.test(lastBlockLine) || this.rules.block.heading.test(lastBlockLine) || this.rules.block.hr.test(lastBlockLine)) {
                                    break;
                                }
                            }
                            const setextContinuation = !this.options.pedantic && /^ {0,3}(?:=+|-+) *$/.test(nextLine) && this.rules.block.lheading.test(`${line}\n${nextLine}`);
                            let continuation = setextContinuation ? `    ${nextLineWithoutTabs.replace(/^ {0,3}/, '')}` : nextLine;
                            const nestedItem = !this.options.pedantic && !lineIsLazy && nextLineWithoutTabs.startsWith('    ') ? this.rules.block.list.exec(line) : null;
                            if (nestedItem?.[2]) {
                                const markerWidth = nestedItem[1].length;
                                const content = nestedItem[2].replace(this.rules.other.leadingSpaceTab, (whitespace)=>expandTabs(whitespace, markerWidth));
                                const padding = content.search(this.rules.other.nonSpaceChar);
                                if (padding > 0 && padding <= 4 && !this.rules.other.nestedBlockMarker.test(content.slice(padding)) && nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= markerWidth + padding && this.rules.other.listInterruptsParagraph.test(nextLineWithoutTabs.slice(markerWidth + padding))) {
                                    continuation = `    ${nextLineWithoutTabs}`;
                                }
                            }
                            itemContents += '\n' + continuation;
                            lineIsLazy = true;
                        }
                        blankLine = !nextLine.trim();
                        src = src.substring(rawLine.length + 1);
                        line = nextLineWithoutTabs.slice(indent);
                    }
                }
                const raw = listSrc.slice(itemStart, taken());
                if (!list.loose) {
                    if (endsWithBlankLine) {
                        list.loose = true;
                    } else if (this.rules.other.doubleBlankLine.test(raw)) {
                        endsWithBlankLine = true;
                    }
                }
                list.items.push({
                    type: 'list_item',
                    raw,
                    task: !!this.options.gfm && this.rules.other.listIsTask.test(itemContents),
                    loose: false,
                    text: itemContents,
                    tokens: []
                });
            }
            const lastItem = list.items.at(-1);
            if (lastItem) {
                lastItem.raw = lastItem.raw.trimEnd();
                lastItem.text = lastItem.text.trimEnd();
            } else {
                return;
            }
            list.raw = listSrc.slice(0, taken()).trimEnd();
            const queueStarts = [];
            const top = this.lexer.state.top;
            for (const item of list.items){
                this.lexer.state.top = false;
                queueStarts.push(this.lexer.inlineQueue.length);
                item.tokens = this.lexer.blockTokens(item.text, []);
                if (!list.loose) {
                    const spacers = item.tokens.filter((t)=>t.type === 'space');
                    const hasMultipleLineBreaks = spacers.length > 0 && spacers.some((t)=>this.rules.other.anyLine.test(t.raw));
                    list.loose = hasMultipleLineBreaks;
                }
            }
            this.lexer.state.top = top;
            for(let i = 0; i < list.items.length; i++){
                const item = list.items[i];
                const itemToken = item.tokens[0];
                if (item.task && (itemToken?.type === 'text' || itemToken?.type === 'paragraph')) {
                    item.text = item.text.replace(this.rules.other.listReplaceTask, '');
                    itemToken.raw = itemToken.raw.replace(this.rules.other.listReplaceTask, '');
                    itemToken.text = itemToken.text.replace(this.rules.other.listReplaceTask, '');
                    const inlineQueue = this.lexer.inlineQueue;
                    for(let j = queueStarts[i]; j < inlineQueue.length; j++){
                        if (inlineQueue[j].tokens === itemToken.tokens) {
                            inlineQueue[j].src = inlineQueue[j].src.replace(this.rules.other.listReplaceTask, '');
                            break;
                        }
                    }
                    const taskRaw = this.rules.other.listTaskCheckbox.exec(item.raw);
                    if (taskRaw) {
                        const checkboxToken = {
                            type: 'checkbox',
                            raw: taskRaw[0] + ' ',
                            checked: taskRaw[0] !== '[ ]'
                        };
                        item.checked = checkboxToken.checked;
                        if (list.loose) {
                            if (item.tokens[0] && [
                                'paragraph',
                                'text'
                            ].includes(item.tokens[0].type) && 'tokens' in item.tokens[0] && item.tokens[0].tokens) {
                                item.tokens[0].raw = checkboxToken.raw + item.tokens[0].raw;
                                item.tokens[0].text = checkboxToken.raw + item.tokens[0].text;
                                item.tokens[0].tokens.unshift(checkboxToken);
                            } else {
                                item.tokens.unshift({
                                    type: 'paragraph',
                                    raw: checkboxToken.raw,
                                    text: checkboxToken.raw,
                                    tokens: [
                                        checkboxToken
                                    ]
                                });
                            }
                        } else {
                            item.tokens.unshift(checkboxToken);
                        }
                    }
                } else if (item.task) {
                    item.task = false;
                }
            }
            if (list.loose) {
                for (const item of list.items){
                    item.loose = true;
                    for (const token of item.tokens){
                        if (token.type === 'text') {
                            token.type = 'paragraph';
                        }
                    }
                }
            }
            return list;
        }
    }
    html(src) {
        const cap = this.rules.block.html.exec(src);
        if (cap) {
            if (this.lexer.state.lastToken?.type === 'paragraph' && !this.rules.other.htmlBeginRegex(4).test(src)) {
                return;
            }
            const raw = trimTrailingBlankLines(cap[0]);
            const token = {
                type: 'html',
                block: true,
                raw,
                pre: cap[1] === 'pre' || cap[1] === 'script' || cap[1] === 'style',
                text: raw
            };
            return token;
        }
    }
    def(src) {
        const cap = this.rules.block.def.exec(src);
        if (cap) {
            if (!this.rules.other.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2], '()') !== -1) {
                return;
            }
            const tag = normalizeLabel(cap[1], this.options.pedantic);
            const href = cap[2] ? cap[2].replace(this.rules.other.hrefBrackets, '$1').replace(this.rules.inline.anyPunctuation, '$1') : '';
            const title = cap[3] ? cap[3].substring(1, cap[3].length - 1).replace(this.rules.inline.anyPunctuation, '$1') : cap[3];
            return {
                type: 'def',
                tag,
                raw: rtrim(cap[0], '\n'),
                href,
                title
            };
        }
    }
    table(src) {
        let headers;
        let aligns;
        if (this.options.gfm && !this.options.pedantic) {
            const header = this.rules.other.tableHeader.exec(src);
            if (!header || !this.rules.other.tableDelimiter.test(header[2])) {
                return;
            }
            headers = splitCells(header[1]);
            aligns = header[2].replace(this.rules.other.tableAlignChars, '').split('|');
            if (headers.length !== aligns.length) {
                return;
            }
        }
        const cap = this.rules.block.table.exec(src);
        if (!cap) {
            return;
        }
        if (!this.rules.other.tableDelimiter.test(cap[2])) {
            return;
        }
        headers ??= splitCells(cap[1]);
        aligns ??= cap[2].replace(this.rules.other.tableAlignChars, '').split('|');
        const rows = cap[3]?.trim() ? cap[3].replace(this.rules.other.tableRowBlankLine, '').split('\n') : [];
        const item = {
            type: 'table',
            raw: rtrim(cap[0], '\n'),
            header: [],
            align: [],
            rows: []
        };
        if (headers.length !== aligns.length) {
            return;
        }
        for (const align of aligns){
            if (this.rules.other.tableAlignRight.test(align)) {
                item.align.push('right');
            } else if (this.rules.other.tableAlignCenter.test(align)) {
                item.align.push('center');
            } else if (this.rules.other.tableAlignLeft.test(align)) {
                item.align.push('left');
            } else {
                item.align.push(null);
            }
        }
        for(let i = 0; i < headers.length; i++){
            item.header.push({
                text: headers[i],
                tokens: this.lexer.inline(headers[i]),
                header: true,
                align: item.align[i]
            });
        }
        for (const row of rows){
            item.rows.push(splitCells(row, item.header.length).map((cell, i)=>{
                return {
                    text: cell,
                    tokens: this.lexer.inline(cell),
                    header: false,
                    align: item.align[i]
                };
            }));
        }
        return item;
    }
    lheading(src) {
        const cap = this.rules.block.lheading.exec(src);
        if (cap) {
            const text = cap[1].trim();
            return {
                type: 'heading',
                raw: rtrim(cap[0], '\n'),
                depth: cap[2].charAt(0) === '=' ? 1 : 2,
                text,
                tokens: this.lexer.inline(text)
            };
        }
    }
    paragraph(src) {
        const cap = this.rules.block.paragraph.exec(src);
        if (cap) {
            const text = cap[1].charAt(cap[1].length - 1) === '\n' ? cap[1].slice(0, -1) : cap[1];
            return {
                type: 'paragraph',
                raw: cap[0],
                text,
                tokens: this.lexer.inline(text)
            };
        }
    }
    text(src) {
        const cap = this.rules.block.text.exec(src);
        if (cap) {
            let raw = cap[0];
            let text = cap[0];
            const continuation = this.rules.other.textIndentedContinuation.exec(src.slice(raw.length));
            if (continuation) {
                raw += continuation[0];
                text += continuation[0].replace(this.rules.other.codeRemoveIndent, '');
            }
            return {
                type: 'text',
                raw,
                text,
                tokens: this.lexer.inline(text)
            };
        }
    }
    escape(src) {
        if (src.charCodeAt(0) !== 92) return;
        const cap = this.rules.inline.escape.exec(src);
        if (cap) {
            return {
                type: 'escape',
                raw: cap[0],
                text: cap[1]
            };
        }
    }
    tag(src) {
        if (src.charCodeAt(0) !== 60) return;
        const cap = this.rules.inline.tag.exec(src);
        if (cap) {
            if (!this.lexer.state.inLink && this.rules.other.startATag.test(cap[0])) {
                this.lexer.state.inLink = true;
            } else if (this.lexer.state.inLink && this.rules.other.endATag.test(cap[0])) {
                this.lexer.state.inLink = false;
            }
            if (!this.lexer.state.inRawBlock && this.rules.other.startPreScriptTag.test(cap[0])) {
                this.lexer.state.inRawBlock = true;
            } else if (this.lexer.state.inRawBlock && this.rules.other.endPreScriptTag.test(cap[0])) {
                this.lexer.state.inRawBlock = false;
            }
            return {
                type: 'html',
                raw: cap[0],
                inLink: this.lexer.state.inLink,
                inRawBlock: this.lexer.state.inRawBlock,
                block: false,
                text: cap[0]
            };
        }
    }
    link(src) {
        if (this.lexer.state.linkParenPossible === false) {
            return undefined;
        }
        const first = src.charCodeAt(0);
        if (first !== 91 && first !== 33) return;
        const cap = this.rules.inline.link.exec(src);
        if (cap) {
            const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
            if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
                return;
            }
            const trimmedUrl = cap[2].trim();
            if (!this.options.pedantic && this.rules.other.startAngleBracket.test(trimmedUrl)) {
                if (!this.rules.other.endAngleBracket.test(trimmedUrl)) {
                    return;
                }
                const rtrimSlash = rtrim(trimmedUrl.slice(0, -1), '\\');
                if ((trimmedUrl.length - rtrimSlash.length) % 2 === 0) {
                    return;
                }
            } else {
                const lastParenIndex = findClosingBracket(cap[2], '()');
                if (lastParenIndex === -2) {
                    return;
                }
                if (lastParenIndex > -1) {
                    const start = cap[0].indexOf('!') === 0 ? 5 : 4;
                    const linkLen = start + cap[1].length + lastParenIndex;
                    cap[2] = cap[2].substring(0, lastParenIndex);
                    cap[0] = cap[0].substring(0, linkLen).trim();
                    cap[3] = '';
                }
            }
            const unescaped = rtrim(cap[0].slice(0, -1), '\\');
            if ((cap[0].length - unescaped.length) % 2 === 0) {
                return;
            }
            let href = cap[2];
            let title = '';
            if (this.options.pedantic) {
                const link = this.rules.other.pedanticHrefTitle.exec(href);
                if (link) {
                    href = link[1];
                    title = link[3];
                }
            } else {
                title = cap[3] ? cap[3].slice(1, -1) : '';
            }
            if (this.options.pedantic) {
                href = href.trim();
            }
            if (this.rules.other.startAngleBracket.test(href)) {
                if (this.options.pedantic && !this.rules.other.endAngleBracket.test(trimmedUrl)) {
                    href = href.slice(1);
                } else {
                    href = href.slice(1, -1);
                }
            }
            return outputLink(cap, {
                href: href ? href.replace(this.rules.inline.anyPunctuation, '$1') : href,
                title: title ? title.replace(this.rules.inline.anyPunctuation, '$1') : title
            }, cap[0], this.lexer, this.rules);
        }
    }
    reflink(src, links) {
        const first = src.charCodeAt(0);
        if (first !== 91 && first !== 33) return;
        let cap;
        if ((cap = this.rules.inline.reflink.exec(src)) || (cap = this.rules.inline.nolink.exec(src))) {
            const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
            if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
                return;
            }
            const link = links[normalizeLabel(cap[2] || cap[1], this.options.pedantic)];
            if (!link) {
                const text = cap[0].charAt(0);
                return {
                    type: 'text',
                    raw: text,
                    text
                };
            }
            return outputLink(cap, link, cap[0], this.lexer, this.rules);
        }
    }
    emStrong(src, maskedSrc, prevChar = '') {
        let match = this.rules.inline.emStrongLDelim.exec(src);
        if (!match) return;
        if (!match[1] && !match[2] && !match[3] && !match[4]) return;
        const delimChar = match[0][0];
        const midRun = prevChar === delimChar;
        const srcStart = maskedSrc.length - src.length;
        let runStart = srcStart;
        while(!this.options.pedantic && runStart > 0 && maskedSrc[runStart - 1] === delimChar){
            runStart--;
        }
        const runPrevChar = [
            ...maskedSrc.slice(Math.max(0, runStart - 2), runStart)
        ].at(-1) ?? '';
        const runPrevPunct = runPrevChar === '*' || runPrevChar === '_' || !!this.rules.inline.punctuation.exec(runPrevChar);
        if (runStart < srcStart) {
            prevChar = runPrevChar;
        }
        const prevPunct = runStart < srcStart ? runPrevPunct : prevChar === '*' || prevChar === '_' || !!this.rules.inline.punctuation.exec(prevChar);
        if (match[4] && prevChar.match(this.rules.other.unicodeAlphaNumeric)) return;
        const nextChar = match[1] || match[3] || '';
        if (!nextChar || !prevChar || prevPunct) {
            const lLength = [
                ...match[0]
            ].length - 1;
            let rDelim, rLength, delimTotal = lLength, midDelimTotal = 0;
            const runLength = srcStart - runStart + lLength;
            const openerCanClose = !this.options.pedantic && !!runPrevChar.trim() && (!!nextChar || delimChar === '*' && !runPrevPunct);
            if (delimChar !== '*' && delimChar !== '_') return;
            const endReg = delimChar === '*' ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd;
            const lastPossibleEmStrongCloserIndex = cachedLastPossibleEmStrongCloserIndex(this, maskedSrc, delimChar);
            const emStrongCloserWindowStart = maskedSrc.length - src.length + lLength;
            if (lastPossibleEmStrongCloserIndex < emStrongCloserWindowStart) return;
            maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
            const lastPossibleEmStrongCloserIndexInWindow = lastPossibleEmStrongCloserIndex - emStrongCloserWindowStart;
            endReg.lastIndex = 0;
            while((match = endReg.exec(maskedSrc)) !== null){
                if (match.index > lastPossibleEmStrongCloserIndexInWindow) break;
                rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];
                if (!rDelim) continue;
                rLength = [
                    ...rDelim
                ].length;
                const closesRun = rLength > delimTotal - lLength;
                if (match[3] || match[4]) {
                    delimTotal += rLength;
                    continue;
                } else if (match[5] || match[6] || openerCanClose && closesRun) {
                    if (runLength % 3 && !((runLength + rLength) % 3)) {
                        if (midRun && (match[5] || match[6])) {
                            break;
                        }
                        midDelimTotal += rLength;
                        continue;
                    }
                }
                delimTotal -= rLength;
                if (delimTotal > 0) continue;
                rLength = Math.min(rLength, rLength + delimTotal + midDelimTotal);
                const lastCharLength = [
                    ...match[0]
                ][0].length;
                const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);
                if (Math.min(lLength, rLength) % 2) {
                    const text = raw.slice(1, -1);
                    return {
                        type: 'em',
                        raw,
                        text,
                        tokens: this.lexer.inlineTokens(text)
                    };
                }
                const text = raw.slice(2, -2);
                return {
                    type: 'strong',
                    raw,
                    text,
                    tokens: this.lexer.inlineTokens(text)
                };
            }
        }
    }
    codespan(src) {
        if (src.charCodeAt(0) !== 96) return;
        const cap = this.rules.inline.code.exec(src);
        if (cap) {
            let text = cap[2].replace(this.rules.other.newLineCharGlobal, ' ');
            const hasNonSpaceChars = this.rules.other.nonSpaceChar.test(text);
            const hasSpaceCharsOnBothEnds = this.rules.other.startingSpaceChar.test(text) && this.rules.other.endingSpaceChar.test(text);
            if (hasNonSpaceChars && hasSpaceCharsOnBothEnds) {
                text = text.substring(1, text.length - 1);
            }
            return {
                type: 'codespan',
                raw: cap[0],
                text
            };
        }
    }
    br(src) {
        const first = src.charCodeAt(0);
        if (first !== 32 && first !== 92 && first !== 10) return;
        const cap = this.rules.inline.br.exec(src);
        if (cap) {
            return {
                type: 'br',
                raw: cap[0]
            };
        }
    }
    del(src, maskedSrc, prevChar = '') {
        if (src.charCodeAt(0) !== 126) return;
        let match = this.rules.inline.delLDelim.exec(src);
        if (!match) return;
        const nextChar = match[1] || '';
        if (!nextChar || !prevChar || this.rules.inline.punctuation.exec(prevChar)) {
            const lLength = [
                ...match[0]
            ].length - 1;
            let rDelim, rLength, delimTotal = lLength;
            const endReg = this.rules.inline.delRDelim;
            const lastPossibleDelCloserIndex = cachedLastPossibleDelCloserIndex(this, maskedSrc);
            const delCloserWindowStart = maskedSrc.length - src.length + lLength;
            if (lastPossibleDelCloserIndex < delCloserWindowStart) return;
            maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
            const lastPossibleDelCloserIndexInWindow = lastPossibleDelCloserIndex - delCloserWindowStart;
            endReg.lastIndex = 0;
            while((match = endReg.exec(maskedSrc)) !== null){
                if (match.index > lastPossibleDelCloserIndexInWindow) break;
                rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];
                if (!rDelim) continue;
                rLength = [
                    ...rDelim
                ].length;
                if (rLength !== lLength) continue;
                if (match[3] || match[4]) {
                    delimTotal += rLength;
                    continue;
                }
                delimTotal -= rLength;
                if (delimTotal > 0) continue;
                rLength = Math.min(rLength, rLength + delimTotal);
                const lastCharLength = [
                    ...match[0]
                ][0].length;
                const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);
                const text = raw.slice(lLength, -lLength);
                return {
                    type: 'del',
                    raw,
                    text,
                    tokens: this.lexer.inlineTokens(text)
                };
            }
        }
    }
    autolink(src) {
        if (src.charCodeAt(0) !== 60) return;
        const cap = this.rules.inline.autolink.exec(src);
        if (cap) {
            let text, href;
            if (cap[2] === '@') {
                text = cap[1];
                href = 'mailto:' + text;
            } else {
                text = cap[1];
                href = text;
            }
            return {
                type: 'link',
                raw: cap[0],
                text,
                href,
                autolink: true,
                tokens: [
                    {
                        type: 'text',
                        raw: text,
                        text
                    }
                ]
            };
        }
    }
    url(src) {
        let cap;
        if (cap = this.rules.inline.url.exec(src)) {
            let text, href;
            if (cap[2] === '@') {
                text = cap[0];
                href = 'mailto:' + text;
            } else {
                let prevCapZero;
                do {
                    prevCapZero = cap[0];
                    cap[0] = this.rules.inline._backpedal.exec(cap[0])?.[0] ?? '';
                }while (prevCapZero !== cap[0])
                text = cap[0];
                if (cap[1] === 'www.') {
                    href = 'http://' + cap[0];
                } else {
                    href = cap[0];
                }
            }
            return {
                type: 'link',
                raw: cap[0],
                text,
                href,
                autolink: true,
                tokens: [
                    {
                        type: 'text',
                        raw: text,
                        text
                    }
                ]
            };
        }
    }
    inlineText(src) {
        const cap = this.rules.inline.text.exec(src);
        if (cap) {
            const escaped = this.lexer.state.inRawBlock;
            return {
                type: 'text',
                raw: cap[0],
                text: escaped ? cap[0] : decodeNumericCharacterReferences(cap[0]),
                escaped
            };
        }
    }
}
