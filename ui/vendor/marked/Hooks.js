import { _defaults } from './defaults.js';
import { _Lexer } from './Lexer.js';
import { _Parser } from './Parser.js';
export class _Hooks {
    options;
    block;
    constructor(options){
        this.options = options || _defaults;
    }
    static passThroughHooks = new Set([
        'preprocess',
        'postprocess',
        'processAllTokens',
        'emStrongMask'
    ]);
    static passThroughHooksRespectAsync = new Set([
        'preprocess',
        'postprocess',
        'processAllTokens'
    ]);
    preprocess(markdown) {
        return markdown;
    }
    postprocess(html) {
        return html;
    }
    processAllTokens(tokens) {
        return tokens;
    }
    emStrongMask(src) {
        return src;
    }
    provideLexer(block = this.block) {
        return block ? _Lexer.lex : _Lexer.lexInline;
    }
    provideParser(block = this.block) {
        return block ? _Parser.parse : _Parser.parseInline;
    }
}
