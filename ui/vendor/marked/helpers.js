import { other } from './rules.js';
const escapeReplacements = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};
const getEscapeReplacement = (ch)=>escapeReplacements[ch];
export function escapeHtmlEntities(html, encode) {
    if (encode) {
        if (other.escapeTest.test(html)) {
            return html.replace(other.escapeReplace, getEscapeReplacement);
        }
    } else {
        if (other.escapeTestNoEncode.test(html)) {
            return html.replace(other.escapeReplaceNoEncode, getEscapeReplacement);
        }
    }
    return html;
}
export function decodeNumericCharacterReferences(text) {
    if (!other.numericCharacterReference.test(text)) {
        return text;
    }
    return text.replace(other.numericCharacterReferenceOrAmpersand, (ref, dec, hex)=>{
        if (dec === undefined && hex === undefined) {
            return '&amp;';
        }
        const code = dec === undefined ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10);
        if (code === 0 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) {
            return '�';
        }
        return code === 38 ? '&amp;' : String.fromCodePoint(code);
    });
}
export function cleanUrl(href) {
    try {
        href = encodeURI(href).replace(other.percentDecode, '%');
    } catch  {
        return null;
    }
    return href;
}
export function splitCells(tableRow, count) {
    const row = tableRow.replace(other.findPipe, (match, offset, str)=>{
        let escaped = false;
        let curr = offset;
        while(--curr >= 0 && str[curr] === '\\')escaped = !escaped;
        if (escaped) {
            return '|';
        } else {
            return ' |';
        }
    }), cells = row.split(other.splitPipe);
    let i = 0;
    if (!cells[0].trim()) {
        cells.shift();
    }
    if (cells.length > 0 && !cells.at(-1)?.trim()) {
        cells.pop();
    }
    if (count) {
        if (cells.length > count) {
            cells.splice(count);
        } else {
            while(cells.length < count)cells.push('');
        }
    }
    for(; i < cells.length; i++){
        cells[i] = cells[i].trim().replace(other.slashPipe, '|');
    }
    return cells;
}
export function rtrim(str, c, invert) {
    const l = str.length;
    if (l === 0) {
        return '';
    }
    let suffLen = 0;
    while(suffLen < l){
        const currChar = str.charAt(l - suffLen - 1);
        if (currChar === c && !invert) {
            suffLen++;
        } else if (currChar !== c && invert) {
            suffLen++;
        } else {
            break;
        }
    }
    return str.slice(0, l - suffLen);
}
export function trimTrailingBlankLines(str) {
    const lines = str.split('\n');
    let end = lines.length - 1;
    while(end >= 0 && other.blankLine.test(lines[end])){
        end--;
    }
    if (lines.length - end <= 2) {
        return str;
    }
    return lines.slice(0, end + 1).join('\n');
}
export function normalizeLabel(label, pedantic = false) {
    const spaces = pedantic ? other.multipleSpaceGlobal : other.multipleSpaceTabGlobal;
    return label.trim().replace(spaces, ' ').toLowerCase().toUpperCase().toLowerCase();
}
export function findClosingBracket(str, b) {
    if (str.indexOf(b[0]) === -1 && str.indexOf(b[1]) === -1) {
        return -1;
    }
    let level = 0;
    for(let i = 0; i < str.length; i++){
        if (str[i] === '\\') {
            i++;
        } else if (str[i] === b[0]) {
            level++;
        } else if (str[i] === b[1]) {
            level--;
            if (level < 0) {
                return i;
            }
        }
    }
    if (level > 0) {
        return -2;
    }
    return -1;
}
const emStrongDelCloserHintStacks = new WeakMap();
function scanLastPossibleEmStrongDelClosers(src) {
    const lastPossibleEmStrongCloserIndex = {
        '*': -1,
        _: -1
    };
    let lastPossibleDelCloserIndex = -1;
    const len = src.length;
    for(let i = 0; i < len; i++){
        const ch = src[i];
        if (ch !== '*' && ch !== '_' && ch !== '~') {
            continue;
        }
        const prev = i === 0 ? '\n' : src[i - 1];
        let j = i + 1;
        while(j < len && src[j] === ch){
            j++;
        }
        if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
            if (ch === '~') {
                lastPossibleDelCloserIndex = i;
            } else {
                lastPossibleEmStrongCloserIndex[ch] = i;
            }
        }
        i = j - 1;
    }
    return {
        maskedSrc: src,
        lastPossibleEmStrongCloserIndex,
        lastPossibleDelCloserIndex
    };
}
export function beginEmStrongDelCloserScan(tokenizer, maskedSrc) {
    const frame = scanLastPossibleEmStrongDelClosers(maskedSrc);
    const stack = emStrongDelCloserHintStacks.get(tokenizer);
    if (stack) {
        stack.push(frame);
    } else {
        emStrongDelCloserHintStacks.set(tokenizer, [
            frame
        ]);
    }
}
export function endEmStrongDelCloserScan(tokenizer) {
    const stack = emStrongDelCloserHintStacks.get(tokenizer);
    if (!stack) {
        return;
    }
    stack.pop();
    if (stack.length === 0) {
        emStrongDelCloserHintStacks.delete(tokenizer);
    }
}
export function cachedLastPossibleEmStrongCloserIndex(tokenizer, maskedSrc, delim) {
    const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
    if (frame && frame.maskedSrc === maskedSrc) {
        return frame.lastPossibleEmStrongCloserIndex[delim];
    }
    return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleEmStrongCloserIndex[delim];
}
export function cachedLastPossibleDelCloserIndex(tokenizer, maskedSrc) {
    const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
    if (frame && frame.maskedSrc === maskedSrc) {
        return frame.lastPossibleDelCloserIndex;
    }
    return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleDelCloserIndex;
}
export function expandTabs(line, indent = 0) {
    let col = indent;
    let expanded = '';
    for (const char of line){
        if (char === '\t') {
            const added = 4 - col % 4;
            expanded += ' '.repeat(added);
            col += added;
        } else {
            expanded += char;
            col++;
        }
    }
    return expanded;
}
export function expandBlockquoteTabs(lines) {
    let fence;
    let inListItem = false;
    return lines.map((line)=>{
        if (inListItem) {
            return line;
        }
        const { depth, expanded, keptIndent, content } = splitBlockquoteLine(line, fence?.depth ?? Infinity);
        if (fence?.depth !== depth) {
            fence = undefined;
        }
        if (fence) {
            const close = other.blockquoteFenceClose.exec(content)?.[1];
            if (!close || close[0] !== fence.marker[0] || close.length < fence.marker.length) {
                return keptIndent;
            }
            fence = undefined;
            return expanded;
        }
        inListItem = other.blockquoteListItemStart.test(content);
        if (inListItem) {
            return line;
        }
        const open = other.blockquoteFenceOpen.exec(content)?.[1];
        if (open) {
            fence = {
                marker: open,
                depth
            };
        }
        return expanded;
    }).join('\n');
}
function splitBlockquoteLine(line, maxDepth) {
    let i = 0;
    let col = 0;
    let depth = 0;
    let contentCol = 0;
    let prefix = '';
    while(depth < maxDepth){
        let j = i;
        let markerCol = col;
        while(line[j] === ' ' || line[j] === '\t'){
            markerCol += tabWidth(line[j], markerCol);
            j++;
        }
        if (line[j] !== '>' || markerCol - contentCol > 3) {
            break;
        }
        prefix += ' '.repeat(markerCol - col) + '>';
        depth++;
        i = j + 1;
        col = markerCol + 1;
        contentCol = line[i] === ' ' || line[i] === '\t' ? col + 1 : col;
    }
    if (depth === 0) {
        return {
            depth,
            expanded: line,
            keptIndent: line,
            content: line
        };
    }
    let indent = '';
    let keptIndent = '';
    while((line[i] === ' ' || line[i] === '\t') && col < contentCol + 4){
        const added = tabWidth(line[i], col);
        indent += ' '.repeat(added);
        keptIndent += col < contentCol && added > 1 ? ' '.repeat(added) : line[i];
        col += added;
        i++;
    }
    const rest = line.slice(i);
    return {
        depth,
        expanded: prefix + indent + rest,
        keptIndent: prefix + keptIndent + rest,
        content: ' '.repeat(Math.max(0, col - contentCol)) + rest
    };
}
function tabWidth(char, col) {
    return char === '\t' ? 4 - col % 4 : 1;
}
